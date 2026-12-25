package com.runout.app;

import android.annotation.TargetApi;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * SecureStore: Runout's secrets (the Claude / OpenAI-compatible / ASOM keys, the music server's password), JS side src/net/secure-store.js.
 *
 *   available()          {available}: false below Android 6 (no AES keys in the Keystore), where the JS keeps using localStorage
 *   get({key})           {value} (null when absent, or when it cannot be decrypted, e.g. restored from a backup onto another phone)
 *   set({key, value})    encrypts with AES-256-GCM under a key generated inside the Android Keystore ("runout.securestore.v1"; the key
 *                        material never leaves the Keystore), and writes iv + ciphertext (Base64) to the app's private preferences
 *   remove({key})
 *
 * Only the ciphertext is ever written; nothing is logged; values are short strings (keys, a password). No permission is needed.
 */
@CapacitorPlugin(name = "SecureStore")
public class SecureStorePlugin extends Plugin {
    private static final String ALIAS = "runout.securestore.v1";
    private static final String PREFS = "runout_securestore";
    private static final int MAX_LEN = 4096;

    private SharedPreferences prefs() { return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE); }
    private static boolean supported() { return Build.VERSION.SDK_INT >= Build.VERSION_CODES.M; }

    @TargetApi(Build.VERSION_CODES.M)   // only reached when supported() (API 23+: AES keys in the Android Keystore)
    private SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(ALIAS)) return ((KeyStore.SecretKeyEntry) ks.getEntry(ALIAS, null)).getSecretKey();
        KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        kg.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build());
        return kg.generateKey();
    }

    private static String validKey(PluginCall call) {
        String k = call.getString("key");
        if (k == null || k.isEmpty() || k.length() > 200) return null;
        return k;
    }

    @PluginMethod
    public void available(PluginCall call) {
        JSObject r = new JSObject();
        boolean ok = false;
        if (supported()) { try { key(); ok = true; } catch (Exception e) { ok = false; } }
        r.put("available", ok);
        call.resolve(r);
    }

    @PluginMethod
    public void get(PluginCall call) {
        String k = validKey(call);
        if (k == null) { call.reject("bad key"); return; }
        JSObject r = new JSObject();
        String stored = prefs().getString(k, null);
        if (stored == null || !supported()) { r.put("value", JSObject.NULL); call.resolve(r); return; }
        try {
            String[] parts = stored.split(":", 2);
            byte[] iv = Base64.decode(parts[0], Base64.NO_WRAP), ct = Base64.decode(parts[1], Base64.NO_WRAP);
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, iv));
            r.put("value", new String(c.doFinal(ct), StandardCharsets.UTF_8));
        } catch (Exception e) {
            prefs().edit().remove(k).apply();       // unreadable (another phone's backup, a reset Keystore): drop it, the owner enters it again
            r.put("value", JSObject.NULL);
        }
        call.resolve(r);
    }

    @PluginMethod
    public void set(PluginCall call) {
        String k = validKey(call), v = call.getString("value");
        if (k == null || v == null || v.length() > MAX_LEN) { call.reject("bad key or value"); return; }
        if (!supported()) { call.reject("unavailable"); return; }
        try {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, key());
            byte[] ct = c.doFinal(v.getBytes(StandardCharsets.UTF_8));
            String out = Base64.encodeToString(c.getIV(), Base64.NO_WRAP) + ":" + Base64.encodeToString(ct, Base64.NO_WRAP);
            if (!prefs().edit().putString(k, out).commit()) { call.reject("write failed"); return; }
            call.resolve();
        } catch (Exception e) {
            call.reject("encrypt failed");
        }
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String k = validKey(call);
        if (k == null) { call.reject("bad key"); return; }
        prefs().edit().remove(k).commit();
        call.resolve();
    }
}
