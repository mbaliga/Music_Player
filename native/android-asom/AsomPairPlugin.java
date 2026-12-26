package com.runout.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.ServiceConnection;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ProviderInfo;
import android.content.pm.ResolveInfo;
import android.database.Cursor;
import android.net.Uri;
import android.os.Binder;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.Parcel;
import android.os.RemoteException;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * AsomPair: Runout's side of pairing with ASOM (A System of Models), the owner's on-device model service
 * (OpenAI-compatible on http://127.0.0.1:11435). Used by src/radio/cloud/asom-pair.js.
 *
 *   discover()  {installed, pairing, consent, provider, port, version, appVersion, hasLocalEngine, catalogueVersion}
 *               Is ASOM on this phone, and where does it listen. Reads ASOM's discovery provider (content://xyz.mdhv.asom.discovery,
 *               no secrets in it). Never binds, never asks anything.
 *   status()    {state, installed, hasToken}    state: not_installed | not_paired | pending | paired | revoked
 *               Asks ASOM's pairing service (bound service, action xyz.mdhv.asom.PAIR) what it holds for Runout. "paired" only when
 *               ASOM says paired AND Runout holds the token. A token ASOM no longer honours (revoked, removed, re-requested) is
 *               dropped here.
 *   pair()      {state, token?}                 Registers a request with ASOM and opens ASOM's OWN consent screen (action
 *               xyz.mdhv.asom.PAIR_CONSENT, pinned to ASOM's package). Resolves when the owner decides there, or when they come back
 *               to Runout without deciding ("pending"). Already paired with a token: resolves "paired" at once, without asking again
 *               (a new request would retire the token ASOM gave before). token is present only when state is "paired".
 *   token()     {token?}                         the stored token (absent when none). Called by the JS only when its own copy is missing.
 *   forget()    {}                               drops Runout's copy of the token (local only: revoking is done in ASOM).
 *
 * Wire contract. ASOM's AIDL (xyz.mdhv.asom.ipc.IAsomPairing: requestPairing(IAsomPairingCallback), @nullable String getToken(),
 * int getStatus(); IAsomPairingCallback: oneway onDecision(int status, @nullable String token); status ints 0 NOT_PAIRED, 1 PENDING,
 * 2 PAIRED, 3 REVOKED) is spoken here by hand with Binder.transact, in the same order AIDL numbers the methods, so the generated
 * Capacitor project needs no AIDL build feature and no copy of ASOM's client library. ASOM's docs/CLIENT_API.md pins that contract.
 *
 * Trust. Every bind, the consent screen and the discovery provider are pinned to ASOM's package (xyz.mdhv.asom): the actions are public,
 * so without the pin any app could pose as ASOM. ASOM itself checks who Runout is (Binder.getCallingUid, package and signing
 * certificate) and shows that on its consent screen. Like ASOM's own client library, Runout does not check ASOM's signing certificate
 * (ASOM's docs: certificates differ between Play, F-Droid and direct APKs).
 *
 * Secrets. The token is kept in Runout's private SharedPreferences (the app sets allowBackup=false) and handed to the web layer only
 * by pair() and token(). Nothing in this file logs, and no error message carries the token.
 */
@CapacitorPlugin(name = "AsomPair")
public class AsomPairPlugin extends Plugin {
    static final String ASOM_PACKAGE = "xyz.mdhv.asom";
    static final String ACTION_PAIR = "xyz.mdhv.asom.PAIR";
    static final String ACTION_CONSENT = "xyz.mdhv.asom.PAIR_CONSENT";
    static final String DISCOVERY_AUTHORITY = "xyz.mdhv.asom.discovery";
    static final int DEFAULT_PORT = 11435;

    static final String PAIRING_DESCRIPTOR = "xyz.mdhv.asom.ipc.IAsomPairing";
    static final String CALLBACK_DESCRIPTOR = "xyz.mdhv.asom.ipc.IAsomPairingCallback";
    static final int TX_REQUEST_PAIRING = IBinder.FIRST_CALL_TRANSACTION;       // requestPairing(IAsomPairingCallback)
    static final int TX_GET_TOKEN = IBinder.FIRST_CALL_TRANSACTION + 1;         // @nullable String getToken()
    static final int TX_GET_STATUS = IBinder.FIRST_CALL_TRANSACTION + 2;        // int getStatus()
    static final int TX_ON_DECISION = IBinder.FIRST_CALL_TRANSACTION;           // oneway onDecision(int, @nullable String)

    static final int NOT_PAIRED = 0, PENDING = 1, PAIRED = 2, REVOKED = 3;

    private static final String PREFS = "runout-asom";
    private static final String PREF_TOKEN = "token";
    private static final long BIND_TIMEOUT_MS = 10_000L;
    private static final long DECISION_TIMEOUT_MS = 10 * 60_000L;
    private static final int TOKEN_MAX = 400;

    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());

    // the one pairing in flight (pair() refuses a second)
    private final Object lock = new Object();
    private PluginCall pairCall = null;
    private IBinder pairBinder = null;
    private ServiceConnection pairConn = null;
    private Binder pairCallback = null;
    private boolean consentOpen = false;    // the consent screen was started and Runout has since gone to the background
    private Runnable pairTimeout = null;

    // ── token store ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

    private SharedPreferences prefs() { return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    private String storedToken() {
        try {
            String t = prefs().getString(PREF_TOKEN, null);
            return t == null || t.trim().isEmpty() ? null : t;
        } catch (Exception e) { return null; }
    }

    private void storeToken(String token) {
        if (token == null) return;
        String t = token.trim();
        if (t.isEmpty() || t.length() > TOKEN_MAX) return;
        prefs().edit().putString(PREF_TOKEN, t).commit();
    }

    private void dropToken() { prefs().edit().remove(PREF_TOKEN).commit(); }

    // ── discovery ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

    private boolean asomInstalled() {
        try {
            getContext().getPackageManager().getPackageInfo(ASOM_PACKAGE, 0);
            return true;
        } catch (Exception e) { return false; }
    }

    /** ASOM's pairing service, pinned to ASOM's package; null when ASOM is not installed (or too old to pair). */
    private Intent pairIntent() {
        try {
            List<ResolveInfo> found = getContext().getPackageManager().queryIntentServices(new Intent(ACTION_PAIR), 0);
            if (found == null) return null;
            for (ResolveInfo r : found) {
                if (r.serviceInfo != null && ASOM_PACKAGE.equals(r.serviceInfo.packageName)) {
                    return new Intent(ACTION_PAIR).setPackage(ASOM_PACKAGE);
                }
            }
        } catch (Exception e) { /* not visible */ }
        return null;
    }

    private boolean consentAvailable() {
        try {
            Intent i = new Intent(ACTION_CONSENT).setPackage(ASOM_PACKAGE);
            List<ResolveInfo> found = getContext().getPackageManager().queryIntentActivities(i, 0);
            return found != null && !found.isEmpty();
        } catch (Exception e) { return false; }
    }

    @PluginMethod
    public void discover(PluginCall call) {
        JSObject o = new JSObject();
        boolean installed = asomInstalled();
        o.put("installed", installed);
        o.put("pairing", installed && pairIntent() != null);
        o.put("consent", installed && consentAvailable());
        o.put("port", DEFAULT_PORT);
        o.put("provider", false);
        if (installed) {
            try {
                PackageInfo pi = getContext().getPackageManager().getPackageInfo(ASOM_PACKAGE, 0);
                if (pi.versionName != null) o.put("appVersion", clip(pi.versionName, 40));
            } catch (Exception e) { /* no version */ }
            readDiscovery(o);
        }
        call.resolve(o);
    }

    /** The discovery row: port, version, capabilities (JSON). Only when the authority belongs to ASOM's package. */
    private void readDiscovery(JSObject o) {
        try {
            ProviderInfo pi = getContext().getPackageManager().resolveContentProvider(DISCOVERY_AUTHORITY, 0);
            if (pi == null || !ASOM_PACKAGE.equals(pi.packageName)) return;
            try (Cursor c = getContext().getContentResolver().query(Uri.parse("content://" + DISCOVERY_AUTHORITY), null, null, null, null)) {
                if (c == null || !c.moveToFirst()) return;
                o.put("provider", true);
                int pc = c.getColumnIndex("port");
                if (pc >= 0) {
                    int port = c.getInt(pc);
                    if (port > 0 && port < 65536) o.put("port", port);
                }
                int vc = c.getColumnIndex("version");
                if (vc >= 0 && c.getString(vc) != null) o.put("version", clip(c.getString(vc), 40));
                int cc = c.getColumnIndex("capabilities");
                if (cc >= 0 && c.getString(cc) != null) {
                    JSONObject caps = new JSONObject(c.getString(cc));
                    o.put("hasLocalEngine", caps.optBoolean("hasLocalEngine", false));
                    o.put("catalogueVersion", caps.optInt("catalogueVersion", 0));
                }
            }
        } catch (Exception e) { /* unreadable: the default port stands */ }
    }

    private static String clip(String s, int n) { return s.length() > n ? s.substring(0, n) : s; }

    // ── the pairing service, spoken by hand ─────────────────────────────────────────────────────────────────────────────────────

    private static int txStatus(IBinder b) throws RemoteException {
        Parcel data = Parcel.obtain(), reply = Parcel.obtain();
        try {
            data.writeInterfaceToken(PAIRING_DESCRIPTOR);
            b.transact(TX_GET_STATUS, data, reply, 0);
            reply.readException();
            return reply.readInt();
        } finally { data.recycle(); reply.recycle(); }
    }

    private static String txToken(IBinder b) throws RemoteException {
        Parcel data = Parcel.obtain(), reply = Parcel.obtain();
        try {
            data.writeInterfaceToken(PAIRING_DESCRIPTOR);
            b.transact(TX_GET_TOKEN, data, reply, 0);
            reply.readException();
            return reply.readString();
        } finally { data.recycle(); reply.recycle(); }
    }

    private static void txRequest(IBinder b, IBinder callback) throws RemoteException {
        Parcel data = Parcel.obtain(), reply = Parcel.obtain();
        try {
            data.writeInterfaceToken(PAIRING_DESCRIPTOR);
            data.writeStrongBinder(callback);
            b.transact(TX_REQUEST_PAIRING, data, reply, 0);
            reply.readException();
        } finally { data.recycle(); reply.recycle(); }
    }

    /** IAsomPairingCallback, by hand: ASOM calls onDecision(status, token) once the owner decides (or closes the screen). */
    private final class DecisionCallback extends Binder {
        DecisionCallback() { attachInterface(null, CALLBACK_DESCRIPTOR); }

        @Override
        protected boolean onTransact(int code, Parcel data, Parcel reply, int flags) throws RemoteException {
            if (code == TX_ON_DECISION) {
                data.enforceInterface(CALLBACK_DESCRIPTOR);
                final int status = data.readInt();
                final String token = data.readString();
                if (status == PAIRED && token != null) storeToken(token);
                final DecisionCallback self = this;
                try { io.execute(() -> finishPair(status, self)); } catch (Exception e) { /* Runout is closing */ }
                return true;
            }
            return super.onTransact(code, data, reply, flags);
        }
    }

    private interface Bound { void run(IBinder binder) throws Exception; }
    private interface Failed { void run(String code, String message); }

    /** Binds ASOM's pairing service (pinned), runs `then` on the io thread with the binder. The caller unbinds via conn[0]. */
    private void bind(final ServiceConnection[] conn, final Bound then, final Failed failed) {
        Intent intent = pairIntent();
        if (intent == null) { failed.run("NOT_INSTALLED", "ASOM is not installed on this phone."); return; }
        final AtomicBoolean done = new AtomicBoolean(false);
        final Runnable timeout = () -> {
            if (done.compareAndSet(false, true)) { unbindQuietly(conn[0]); failed.run("TIMEOUT", "ASOM did not answer."); }
        };
        conn[0] = new ServiceConnection() {
            @Override public void onServiceConnected(ComponentName name, final IBinder service) {
                if (!done.compareAndSet(false, true)) return;
                main.removeCallbacks(timeout);
                if (service == null || name == null || !ASOM_PACKAGE.equals(name.getPackageName())) {
                    unbindQuietly(conn[0]); failed.run("ERROR", "ASOM's pairing service did not answer."); return;
                }
                io.execute(() -> {
                    try { then.run(service); }
                    catch (Exception e) { unbindQuietly(conn[0]); failed.run("ERROR", "ASOM's pairing service failed."); }
                });
            }
            @Override public void onServiceDisconnected(ComponentName name) { /* the in-flight call fails with RemoteException */ }
            @Override public void onNullBinding(ComponentName name) {
                if (done.compareAndSet(false, true)) { main.removeCallbacks(timeout); unbindQuietly(conn[0]); failed.run("ERROR", "ASOM refused the connection."); }
            }
        };
        boolean ok;
        try { ok = getContext().bindService(intent, conn[0], Context.BIND_AUTO_CREATE); }
        catch (SecurityException e) { ok = false; }
        if (!ok) {
            if (done.compareAndSet(false, true)) { unbindQuietly(conn[0]); failed.run("ERROR", "Could not connect to ASOM."); }
            return;
        }
        main.postDelayed(timeout, BIND_TIMEOUT_MS);
    }

    private void unbindQuietly(ServiceConnection c) {
        if (c == null) return;
        try { getContext().unbindService(c); } catch (Exception e) { /* already unbound */ }
    }

    /** What ASOM's status means for Runout, keeping or dropping the stored token. May recover an undelivered token (one-shot). */
    private String reconcile(IBinder b, int status) throws RemoteException {
        switch (status) {
            case PAIRED:
                if (storedToken() == null) storeToken(txToken(b));
                return storedToken() != null ? "paired" : "not_paired";
            case PENDING:
                dropToken();     // a pending request retired the old token
                return "pending";
            case REVOKED:
                dropToken();
                return "revoked";
            default:
                dropToken();     // removed or never paired: a token held here is no longer honoured
                return "not_paired";
        }
    }

    // ── status ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

    @PluginMethod
    public void status(final PluginCall call) {
        if (!asomInstalled()) { call.resolve(state("not_installed", false)); return; }
        final ServiceConnection[] conn = new ServiceConnection[1];
        bind(conn, (b) -> {
            String s;
            try { s = reconcile(b, txStatus(b)); }
            finally { unbindQuietly(conn[0]); }
            JSObject o = state(s, true);
            o.put("hasToken", storedToken() != null);
            call.resolve(o);
        }, (code, message) -> {
            if ("NOT_INSTALLED".equals(code)) {
                JSObject o = state("error", true);
                o.put("reason", "no_pairing_service");
                call.resolve(o);
            } else call.reject(message, code);
        });
    }

    private JSObject state(String s, boolean installed) {
        JSObject o = new JSObject();
        o.put("state", s);
        o.put("installed", installed);
        o.put("hasToken", "paired".equals(s) && storedToken() != null);
        return o;
    }

    // ── pair ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

    @PluginMethod
    public void pair(final PluginCall call) {
        synchronized (lock) {
            if (pairCall != null) { call.reject("Pairing with ASOM is already open.", "BUSY"); return; }
            pairCall = call;
        }
        if (!asomInstalled()) { endPair(state("not_installed", false)); return; }
        final ServiceConnection[] conn = new ServiceConnection[1];
        bind(conn, (b) -> {
            synchronized (lock) { pairConn = conn[0]; pairBinder = b; }
            int status = txStatus(b);
            if (status == PAIRED && storedToken() != null) { finishWith(reconcile(b, status)); return; }
            if (status == REVOKED) { finishWith(reconcile(b, status)); return; }   // ASOM refuses a revoked app until the owner removes it there
            final Activity activity = getActivity();
            if (activity == null) { failPair("NO_ACTIVITY", "Open Runout and try again."); return; }
            DecisionCallback cb = new DecisionCallback();
            synchronized (lock) { pairCallback = cb; }
            txRequest(b, cb);
            main.post(() -> {
                synchronized (lock) { if (pairCall == null || pairCallback != cb) return; }   // already finished (failed or answered)
                try {
                    activity.startActivity(new Intent(ACTION_CONSENT).setPackage(ASOM_PACKAGE));
                    synchronized (lock) {
                        pairTimeout = () -> io.execute(() -> rereadAndFinish());
                        main.postDelayed(pairTimeout, DECISION_TIMEOUT_MS);
                    }
                } catch (ActivityNotFoundException | SecurityException e) {
                    io.execute(() -> failPair("NO_CONSENT", "This ASOM cannot show its pairing screen. Update ASOM."));
                }
            });
        }, (code, message) -> {
            if ("NOT_INSTALLED".equals(code)) {
                JSObject o = state("error", true);
                o.put("reason", "no_pairing_service");
                endPair(o);
            } else failPair(code, message);
        });
    }

    /** Runout is in the background while ASOM's screen is up. */
    @Override
    protected void handleOnPause() {
        synchronized (lock) { if (pairCall != null && pairCallback != null) consentOpen = true; }
    }

    /** Back in Runout: if the owner left ASOM's screen without deciding, no callback ever comes. Ask ASOM where things stand. */
    @Override
    protected void handleOnResume() {
        boolean back;
        synchronized (lock) { back = pairCall != null && consentOpen; }
        if (back) { try { io.execute(this::rereadAndFinish); } catch (Exception e) { /* closing */ } }
    }

    private void rereadAndFinish() {
        IBinder b;
        synchronized (lock) { b = pairBinder; if (pairCall == null) return; }
        try { finishWith(b == null ? "error" : reconcile(b, txStatus(b))); }
        catch (Exception e) { failPair("ERROR", "ASOM's pairing service failed."); }
    }

    /** The callback's decision. A late callback (after a resume already finished the call) is ignored, except that its token is kept. */
    private void finishPair(int status, Binder from) {
        IBinder b;
        synchronized (lock) { if (pairCall == null || pairCallback != from) return; b = pairBinder; }
        try { finishWith(b == null ? (status == PAIRED && storedToken() != null ? "paired" : "error") : reconcile(b, status)); }
        catch (Exception e) {
            // ASOM went away after deciding: trust the decision itself
            finishWith(status == PAIRED && storedToken() != null ? "paired" : status == PENDING ? "pending" : status == REVOKED ? "revoked" : "not_paired");
        }
    }

    private void finishWith(String s) {
        JSObject o = state(s, true);
        if ("paired".equals(s)) {
            String t = storedToken();
            if (t != null) o.put("token", t);
        }
        endPair(o);
    }

    private void failPair(String code, String message) {
        PluginCall c = takePair();
        if (c != null) c.reject(message, code);
    }

    private void endPair(JSObject result) {
        PluginCall c = takePair();
        if (c != null) c.resolve(result);
    }

    /** Clears the in-flight pairing (unbinds, cancels the timeout) and hands back its call, once. */
    private PluginCall takePair() {
        PluginCall c;
        ServiceConnection conn;
        synchronized (lock) {
            c = pairCall; conn = pairConn;
            if (pairTimeout != null) main.removeCallbacks(pairTimeout);
            pairCall = null; pairConn = null; pairBinder = null; pairCallback = null; pairTimeout = null; consentOpen = false;
        }
        unbindQuietly(conn);
        return c;
    }

    // ── token / forget ──────────────────────────────────────────────────────────────────────────────────────────────────────────

    @PluginMethod
    public void token(PluginCall call) {
        JSObject o = new JSObject();
        String t = storedToken();
        if (t != null) o.put("token", t);     // absent when Runout holds none
        call.resolve(o);
    }

    @PluginMethod
    public void forget(PluginCall call) {
        dropToken();
        call.resolve(new JSObject());
    }

    @Override
    protected void handleOnDestroy() {
        PluginCall c = takePair();
        if (c != null) c.reject("Runout closed before ASOM answered.", "CLOSED");
        io.shutdown();
    }
}
