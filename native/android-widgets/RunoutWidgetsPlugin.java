package com.runout.app;

import android.content.Intent;

import com.asystemofcells.widgetkit.Snapshot;
import com.asystemofcells.widgetkit.WidgetKit;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * RunoutWidgets: the page's side of the home screen widgets (docs/WIDGETS.md).
 *
 *   publish({json, playingOnly})   keep the summary and redraw the placed widgets; resolves {placed}, false when there is none to draw
 *   takeOpen()                     what a widget press asked for before the page was ready: {what} or {}
 * Event: open {what}               the same, while the page is up
 */
@CapacitorPlugin(name = "RunoutWidgets")
public class RunoutWidgetsPlugin extends Plugin {
    private String waiting;
    private boolean asked;

    @Override public void load() {
        waiting = what(getActivity() == null ? null : getActivity().getIntent());
        new Thread(() -> {
            WidgetKit.followTextSize(getContext().getApplicationContext(), RunoutWidgets.ALL);
            WidgetKit.offerPreviews(getContext().getApplicationContext(), RunoutWidgets.ALL);
        }, "runout-widgets").start();
    }

    @Override protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        String w = what(intent);
        if (w == null) return;
        if (!asked) { waiting = w; return; }
        JSObject o = new JSObject();
        o.put("what", w);
        notifyListeners("open", o);
    }

    private static String what(Intent i) {
        String w = i == null || !Intent.ACTION_VIEW.equals(i.getAction()) ? null : i.getStringExtra(WidgetKit.EXTRA_OPEN);
        return w == null || w.length() > 600 ? null : w;
    }

    @PluginMethod public void publish(PluginCall call) {
        String json = call.getString("json", "");
        boolean kept = Snapshot.write(getContext(), RunoutWidgets.FILE, json);
        if (kept) { if (Boolean.TRUE.equals(call.getBoolean("playingOnly", false))) RunoutWidgets.playingChanged(getContext()); else RunoutWidgets.changed(getContext()); }
        JSObject r = new JSObject();
        r.put("placed", WidgetKit.placed(getContext(), RunoutWidgets.ALL));
        r.put("kept", kept);
        call.resolve(r);
    }

    @PluginMethod public void takeOpen(PluginCall call) {
        asked = true;
        JSObject r = new JSObject();
        if (waiting != null) r.put("what", waiting);
        waiting = null;
        // An old press must not run again when Android rebuilds the screen.
        if (getActivity() != null && getActivity().getIntent() != null) getActivity().getIntent().removeExtra(WidgetKit.EXTRA_OPEN);
        call.resolve(r);
    }
}
