package com.runout.app;

import android.content.pm.PackageInfo;
import android.net.Uri;
import android.util.Log;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;

import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.lang.reflect.Method;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * RunoutIsolation: lets the app's own pages become cross-origin isolated inside the Android WebView, so the audio engine
 * (src/audio-engine.js) can use its SharedArrayBuffer path (the low-latency one) instead of the postMessage fallback.
 *
 * Android WebView ignores COOP/COEP. Since androidx.webkit 1.18.0 (WebView 153+) an app may name trusted origins in
 * Profile#setCrossOriginIsolatedAllowlist; a page of such an origin that sends Document-Isolation-Policy becomes cross-origin isolated.
 * This plugin does both halves, for the app's own origin only (scheme://host that Capacitor serves the bundled web build from):
 *
 *   1. load() (runs while the Bridge is built, BEFORE the first page load) wraps Capacitor's BridgeWebViewClient. Every response
 *      the local server answers for that origin gets
 *          Document-Isolation-Policy: isolate-and-credentialless
 *          Cross-Origin-Opener-Policy: same-origin            (ignored by WebView today; matches serve.py)
 *          Cross-Origin-Embedder-Policy: credentialless       (same)
 *      "credentialless", never "require-corp": cross-origin images and radio streams that send no CORP header still load (without
 *      cookies, which they never needed). fetch() to LRCLIB, Open-Meteo, Navidrome or the model APIs is CORS and is not affected.
 *      Responses for any other origin are passed through untouched.
 *   2. It puts that one origin on the profile's cross-origin-isolated allowlist, through reflection, so this file also compiles
 *      against the androidx.webkit Capacitor 6 ships (1.9.0). With an older library or WebView it records why and does nothing.
 *
 * Nothing here is required: if either half is missing, crossOriginIsolated stays false and the engine keeps its postMessage path.
 *
 *   status()        {origin, headers, responses, allowlist, reason, webView, androidxWebkit}   for Settings / diagnostics
 *   report({line})  writes the web layer's one "audio path" line to logcat (tag "Runout"); Capacitor's own console relay is off
 */
@CapacitorPlugin(name = "RunoutIsolation")
public class CrossOriginIsolationPlugin extends Plugin {
    static final String TAG = "Runout";
    static final String DIP = "isolate-and-credentialless";

    private static final AtomicInteger RESPONSES = new AtomicInteger();
    private String origin = "";
    private boolean headers = false;
    private String allowlist = "not tried";
    private String reason = "";

    @Override
    public void load() {
        Bridge bridge = getBridge();
        try {
            if (bridge.getServerUrl() != null) {
                reason = "server.url is set (live reload): pages do not come from the local scheme";
                Log.i(TAG, "isolation: skipped, " + reason);
                return;
            }
            String scheme = lower(bridge.getScheme());
            String host = lower(bridge.getHost());
            origin = scheme + "://" + host;
            bridge.setWebViewClient(new IsolatingClient(bridge, scheme, host));
            headers = true;
        } catch (Throwable t) {
            reason = "could not wrap the WebViewClient: " + t;
            Log.w(TAG, "isolation: " + reason);
            return;
        }
        allowlist = setAllowlist(bridge.getWebView(), origin);
        Log.i(TAG, "isolation: Document-Isolation-Policy on " + origin + "; allowlist " + allowlist
            + (reason.isEmpty() ? "" : " (" + reason + ")") + "; WebView " + webViewVersion());
    }

    /** "set", or "unsupported" / "failed" with the cause in this.reason. Must run on the UI thread (load() does). */
    private String setAllowlist(WebView webView, String origin) {
        Object feature = featureName("CROSS_ORIGIN_ISOLATED_ALLOWLIST");
        if (feature == null) { reason = "androidx.webkit is older than 1.18.0"; return "unsupported"; }
        if (!featureSupported((String) feature)) { reason = "this WebView has no cross-origin-isolated allowlist (needs WebView 153 or later)"; return "unsupported"; }
        try {
            Object profile = profileOf(webView);
            if (profile == null) { reason = "no WebView profile"; return "unsupported"; }
            Class<?> profileApi = Class.forName("androidx.webkit.Profile");
            Method set = null;
            for (Method m : profileApi.getMethods()) {
                if ("setCrossOriginIsolatedAllowlist".equals(m.getName()) && m.getParameterTypes().length == 1) { set = m; break; }
            }
            if (set == null) { reason = "Profile has no setCrossOriginIsolatedAllowlist(…)"; return "unsupported"; }
            Class<?> param = set.getParameterTypes()[0];
            Set<String> rules = new HashSet<>();
            rules.add(origin);
            Object arg;
            if (param.isAssignableFrom(HashSet.class)) arg = rules;
            else if (param.isAssignableFrom(java.util.ArrayList.class)) arg = new java.util.ArrayList<>(rules);
            else { reason = "unexpected parameter type " + param.getName(); return "unsupported"; }
            set.invoke(profile, arg);
            Method get = profileApi.getMethod("getCrossOriginIsolatedAllowlist");
            Object now = get.invoke(profile);
            if (now instanceof Collection && !((Collection<?>) now).contains(origin)) { reason = "allowlist reads back without " + origin; return "failed"; }
            return "set";
        } catch (Throwable t) {
            Throwable c = t.getCause() != null ? t.getCause() : t;
            reason = c.getClass().getSimpleName() + ": " + c.getMessage();
            return "failed";
        }
    }

    private static Object featureName(String field) {
        try { return Class.forName("androidx.webkit.WebViewFeature").getField(field).get(null); }
        catch (Throwable t) { return null; }
    }

    private static boolean featureSupported(String feature) {
        // by reflection: androidx.webkit is on the app's classpath only when the 1.18 line is added (the fallback build has it only inside Capacitor)
        try { return (Boolean) Class.forName("androidx.webkit.WebViewFeature").getMethod("isFeatureSupported", String.class).invoke(null, feature); }
        catch (Throwable t) { return false; }   // older libraries throw on a feature name they do not know
    }

    private static Object profileOf(WebView webView) throws Exception {
        Object multi = featureName("MULTI_PROFILE");
        if (multi != null && featureSupported((String) multi)) {
            try { return Class.forName("androidx.webkit.WebViewCompat").getMethod("getProfile", WebView.class).invoke(null, webView); }
            catch (NoSuchMethodException ignored) { /* fall through to the profile store */ }
        }
        Class<?> store = Class.forName("androidx.webkit.ProfileStore");
        Object inst = store.getMethod("getInstance").invoke(null);
        return store.getMethod("getProfile", String.class).invoke(inst, "Default");
    }

    private String webViewVersion() {
        try {
            PackageInfo p = (PackageInfo) Class.forName("androidx.webkit.WebViewCompat").getMethod("getCurrentWebViewPackage", android.content.Context.class).invoke(null, getContext());
            return p == null ? "unknown" : p.packageName + " " + p.versionName;
        } catch (Throwable t) { return "unknown"; }
    }

    private static String lower(String s) { return s == null ? "" : s.toLowerCase(Locale.ROOT); }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject o = new JSObject();
        o.put("origin", origin);
        o.put("headers", headers);
        o.put("responses", RESPONSES.get());
        o.put("allowlist", allowlist);
        o.put("reason", reason);
        o.put("webView", webViewVersion());
        o.put("androidxWebkit", featureName("CROSS_ORIGIN_ISOLATED_ALLOWLIST") != null ? "1.18.0+" : "older than 1.18.0");
        call.resolve(o);
    }

    @PluginMethod
    public void report(PluginCall call) {
        String line = call.getString("line", "");
        if (line == null) line = "";
        if (line.length() > 300) line = line.substring(0, 300);
        Log.i(TAG, line);
        call.resolve();
    }

    /** Capacitor's client, plus the isolation headers on the app's own origin. Everything else behaves exactly as before. */
    static final class IsolatingClient extends BridgeWebViewClient {
        private final String scheme;
        private final String host;

        IsolatingClient(Bridge bridge, String scheme, String host) {
            super(bridge);
            this.scheme = scheme;
            this.host = host;
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            WebResourceResponse res = super.shouldInterceptRequest(view, request);
            if (res == null || request == null) return res;
            try {
                Uri u = request.getUrl();
                if (u == null || !scheme.equals(lower(u.getScheme())) || !host.equals(lower(u.getHost()))) return res;
                Map<String, String> h = new HashMap<>();
                Map<String, String> had = res.getResponseHeaders();
                if (had != null) h.putAll(had);    // a copy: Capacitor may hand the same map to every response
                h.put("Document-Isolation-Policy", DIP);
                h.put("Cross-Origin-Opener-Policy", "same-origin");
                h.put("Cross-Origin-Embedder-Policy", "credentialless");
                res.setResponseHeaders(h);
                RESPONSES.incrementAndGet();
            } catch (Throwable ignored) { /* never break a page load over a header */ }
            return res;
        }
    }
}
