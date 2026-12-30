package com.runout.app;

import android.content.Intent;

import com.asystemofcells.rhythmnow.RhythmNow;
import com.asystemofcells.rhythmnow.RhythmNowReader;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * RhythmNow: Ebbflow's live concentration reading for src/context/concentration.js (docs/EBBFLOW.md).
 *
 *   start() / stop()   listen, or not. Each new reading arrives as a "now" event:
 *                      { state: 'concentrating'|'between'|'resting'|'unknown', level: 0..100 | null, why: string | null, sample: boolean }
 *   openAllow()        Ebbflow's page where the person switches Runout on -> { opened }
 *
 * Only the word and the number: Ebbflow never hands out the signal, and answers only while the person has Runout switched on there. The reading
 * always ends in 'unknown' (switched off, stopped, removed, never installed), so the volume always finds its way back.
 */
@CapacitorPlugin(name = "RhythmNow")
public class RhythmNowPlugin extends Plugin {
    private RhythmNowReader reader;

    @PluginMethod
    public void start(final PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (reader == null) {
                reader = new RhythmNowReader(getContext(), this::heard);
                reader.start();
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void stop(final PluginCall call) {
        getActivity().runOnUiThread(() -> { end(); call.resolve(); });
    }

    @PluginMethod
    public void openAllow(final PluginCall call) {
        Intent i = RhythmNowReader.allowIntent(getContext());
        boolean opened = false;
        try {
            if (i != null) { getContext().startActivity(i); opened = true; }
        } catch (RuntimeException e) { /* gone since we looked */ }
        call.resolve(new JSObject().put("opened", opened));
    }

    private void heard(RhythmNow n) {
        JSObject o = new JSObject();
        o.put("state", n.state);
        o.put("level", n.known() ? (Object) n.level : JSObject.NULL);
        o.put("why", n.known() ? JSObject.NULL : (Object) n.why);
        o.put("sample", n.sample);
        notifyListeners("now", o, true);
    }

    private void end() {
        if (reader != null) reader.stop();
        reader = null;
    }

    /** Back in front: Ebbflow may have been installed, or Runout switched on there, meanwhile. */
    @Override
    protected void handleOnResume() {
        if (reader != null) reader.look();
    }

    @Override
    protected void handleOnDestroy() {
        end();
    }
}
