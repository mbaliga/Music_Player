package com.runout.app;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.ArrayList;

/**
 * CallIn: what a listener's call to Runout's You / You City station needs from Android (src/radio/call).
 *
 *   available()        {recognizer, onDevice, sdk}       is there a speech recogniser, and one that runs on the device
 *   status()           {inCall}                          the phone is in a call or ringing (AudioManager mode; no permission needed):
 *                                                        the station never rings the listener then
 *   listen({maxMs, onDeviceOnly})  -> {text, onDevice}   the words of the call. Asks for RECORD_AUDIO the first time (only when the
 *                                                        listener starts talking). Emits "partial" {text} while it hears them.
 *                                                        onDeviceOnly (the default): only Android's on-device recogniser is used
 *                                                        (createOnDeviceSpeechRecognizer, Android 12+); with none, it rejects
 *                                                        NO_ON_DEVICE and the listener types the words instead. Nothing is sent
 *                                                        anywhere by this plugin.
 *   stop()             the listener tapped Send: finish and resolve listen() with what was heard
 *   cancel()           drop everything; listen() resolves {text: "", cancelled: true}
 *
 * The audio itself is recorded by the WebView (getUserMedia); this plugin only turns speech into text. Everything runs on the main thread,
 * as SpeechRecognizer requires.
 */
@CapacitorPlugin(name = "CallIn", permissions = { @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO }) })
public class CallInPlugin extends Plugin {
    private SpeechRecognizer recognizer = null;
    private PluginCall pending = null;
    private String partial = "";
    private boolean onDeviceUsed = false;

    private boolean onDeviceAvailable() {
        if (Build.VERSION.SDK_INT < 31) return false;
        if (Build.VERSION.SDK_INT >= 33) {
            try { return SpeechRecognizer.isOnDeviceRecognitionAvailable(getContext()); } catch (Exception e) { return false; }
        }
        return true;   // Android 12: createOnDeviceSpeechRecognizer exists; whether a model is installed shows on first use (error -> typed)
    }

    @PluginMethod
    public void available(PluginCall call) {
        JSObject o = new JSObject();
        boolean any = false;
        try { any = SpeechRecognizer.isRecognitionAvailable(getContext()); } catch (Exception e) { any = false; }
        o.put("recognizer", any);
        o.put("onDevice", onDeviceAvailable());
        o.put("sdk", Build.VERSION.SDK_INT);
        call.resolve(o);
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject o = new JSObject();
        boolean inCall = false;
        try {
            AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
            int mode = am != null ? am.getMode() : AudioManager.MODE_NORMAL;
            inCall = mode == AudioManager.MODE_IN_CALL || mode == AudioManager.MODE_IN_COMMUNICATION || mode == AudioManager.MODE_RINGTONE;
        } catch (Exception e) { inCall = false; }
        o.put("inCall", inCall);
        call.resolve(o);
    }

    @PluginMethod
    public void listen(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "afterMicPermission");
            return;
        }
        startListening(call);
    }

    @PermissionCallback
    private void afterMicPermission(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) startListening(call);
        else call.reject("The microphone was not allowed.", "MIC_DENIED");
    }

    private void startListening(final PluginCall call) {
        final boolean onDeviceOnly = call.getBoolean("onDeviceOnly", true);
        final int maxMs = Math.max(2000, Math.min(30000, call.getInt("maxMs", 20000)));
        getBridge().executeOnMainThread(new Runnable() {
            @Override public void run() {
                finish(null, true);   // a listen still running is replaced
                SpeechRecognizer r = null;
                boolean onDevice = false;
                try {
                    if (onDeviceAvailable()) { r = SpeechRecognizer.createOnDeviceSpeechRecognizer(getContext()); onDevice = true; }
                    else if (!onDeviceOnly && SpeechRecognizer.isRecognitionAvailable(getContext())) r = SpeechRecognizer.createSpeechRecognizer(getContext());
                } catch (Exception e) { r = null; }
                if (r == null) { call.reject("No on-device speech recognition on this phone.", "NO_ON_DEVICE"); return; }
                recognizer = r;
                pending = call;
                partial = "";
                onDeviceUsed = onDevice;
                r.setRecognitionListener(new RecognitionListener() {
                    @Override public void onReadyForSpeech(Bundle params) {}
                    @Override public void onBeginningOfSpeech() {}
                    @Override public void onRmsChanged(float rmsdB) {}
                    @Override public void onBufferReceived(byte[] buffer) {}
                    @Override public void onEndOfSpeech() {}
                    @Override public void onEvent(int eventType, Bundle params) {}
                    @Override public void onError(int error) {
                        // no match / silence is not a failure: the call still has its clip, and the listener may type the words
                        finish(partial, false);
                    }
                    @Override public void onPartialResults(Bundle b) {
                        String t = best(b);
                        if (t != null && !t.isEmpty()) {
                            partial = t;
                            JSObject o = new JSObject(); o.put("text", t);
                            notifyListeners("partial", o);
                        }
                    }
                    @Override public void onResults(Bundle b) {
                        String t = best(b);
                        finish(t != null && !t.isEmpty() ? t : partial, false);
                    }
                });
                Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                i.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
                i.putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true);
                i.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
                i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS, (long) maxMs);
                i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 4000L);
                i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 3000L);
                try { r.startListening(i); }
                catch (Exception e) { finish(null, true); call.reject("Speech recognition could not start.", "START_FAILED"); }
            }
        });
    }

    private static String best(Bundle b) {
        if (b == null) return null;
        ArrayList<String> list = b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        return list != null && !list.isEmpty() ? list.get(0) : null;
    }

    /** Resolve the pending listen (text, or cancelled) and let the recogniser go. Main thread. */
    private void finish(String text, boolean cancelled) {
        PluginCall c = pending;
        pending = null;
        if (recognizer != null) {
            try { if (cancelled) recognizer.cancel(); } catch (Exception e) { /* */ }
            try { recognizer.destroy(); } catch (Exception e) { /* */ }
            recognizer = null;
        }
        if (c != null) {
            JSObject o = new JSObject();
            o.put("text", text == null ? "" : text);
            o.put("onDevice", onDeviceUsed);
            if (cancelled) o.put("cancelled", true);
            c.resolve(o);
        }
    }

    @PluginMethod
    public void stop(final PluginCall call) {
        getBridge().executeOnMainThread(new Runnable() {
            @Override public void run() {
                // stopListening makes the recogniser deliver onResults with what it heard; finish() runs there
                try { if (recognizer != null) recognizer.stopListening(); else finish(partial, false); } catch (Exception e) { finish(partial, false); }
                call.resolve();
            }
        });
    }

    @PluginMethod
    public void cancel(final PluginCall call) {
        getBridge().executeOnMainThread(new Runnable() {
            @Override public void run() { finish(null, true); call.resolve(); }
        });
    }

    @Override
    protected void handleOnDestroy() {
        getBridge().executeOnMainThread(new Runnable() { @Override public void run() { finish(null, true); } });
    }
}
