package com.runout.app;

import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.os.BatteryManager;
import android.os.Build;
import android.os.OutcomeReceiver;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/**
 * DeviceSignals: what "Right now" (src/context/) reads from the phone and the body. Every reading is optional.
 *
 *   getSnapshot()        { battery: {level 0..1, charging}, output: 'headphones'|'bluetooth'|'speaker', cadence: steps a minute | null,
 *                          heartRate: {bpm, ageSec} | null, stepsToday | null, health: 'granted'|'denied'|'unavailable',
 *                          activity: 'granted'|'denied'|'unavailable' }
 *   startCadence()       listen to the step detector (TYPE_STEP_DETECTOR, low power); needs ACTIVITY_RECOGNITION on API 29+
 *   stopCadence()
 *   requestActivity()    ask for the Physical activity permission              -> { state }
 *   requestHealth()      ask Health Connect for heart rate + steps (read only)  -> { state }
 *   openHealthSettings() Health Connect's own screen, where the access can be reviewed or removed
 *
 * Health Connect is read through the Android 14+ framework API (android.health.connect), so no library and no Kotlin are needed; on older
 * Android it reports 'unavailable'. Heart rate is the newest sample of the last 30 minutes (a watch syncs every few minutes, so this is not
 * live); steps are today's total. Nothing is written to Health Connect and nothing leaves the phone.
 */
@CapacitorPlugin(
    name = "DeviceSignals",
    permissions = {
        @Permission(strings = { "android.permission.ACTIVITY_RECOGNITION" }, alias = "activity"),
        @Permission(strings = { "android.permission.health.READ_HEART_RATE", "android.permission.health.READ_STEPS" }, alias = "health")
    }
)
public class DeviceSignalsPlugin extends Plugin implements SensorEventListener {
    static final String[] HEALTH = { "android.permission.health.READ_HEART_RATE", "android.permission.health.READ_STEPS" };
    private final Executor io = Executors.newSingleThreadExecutor();    // getSnapshot's work
    private final Executor io2 = Executors.newSingleThreadExecutor();   // Health Connect answers (io waits on them)
    private final ArrayList<Long> steps = new ArrayList<>();   // step detector timestamps, ms (elapsed realtime)
    private boolean listening = false;

    // ── snapshot ────────────────────────────────────────────────────────────────────────────────────────────────────────
    @PluginMethod
    public void getSnapshot(final PluginCall call) {
        io.execute(new Runnable() {
            @Override public void run() {
                JSObject out = new JSObject();
                try { out.put("battery", battery()); } catch (Exception ignored) { }
                try { out.put("output", output()); } catch (Exception ignored) { }
                Integer spm = cadence();
                out.put("cadence", spm == null ? JSObject.NULL : spm);
                out.put("activity", activityState());
                String hs = healthState();
                out.put("health", hs);
                if ("granted".equals(hs)) {
                    try { JSObject hr = heartRate(); out.put("heartRate", hr == null ? JSObject.NULL : hr); } catch (Exception ignored) { }
                    try { Long st = stepsToday(); out.put("stepsToday", st == null ? JSObject.NULL : st); } catch (Exception ignored) { }
                }
                call.resolve(out);
            }
        });
    }

    private JSObject battery() {
        Intent b = getContext().registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        JSObject o = new JSObject();
        if (b == null) return o;
        int level = b.getIntExtra(BatteryManager.EXTRA_LEVEL, -1), scale = b.getIntExtra(BatteryManager.EXTRA_SCALE, -1);
        int status = b.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
        if (level >= 0 && scale > 0) o.put("level", level / (double) scale);
        o.put("charging", status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL);
        return o;
    }

    private String output() {
        AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        if (am == null || Build.VERSION.SDK_INT < 23) return "speaker";
        boolean wired = false, bt = false;
        for (AudioDeviceInfo d : am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
            int t = d.getType();
            if (t == AudioDeviceInfo.TYPE_WIRED_HEADPHONES || t == AudioDeviceInfo.TYPE_WIRED_HEADSET || t == AudioDeviceInfo.TYPE_USB_HEADSET) wired = true;
            if (t == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP || (Build.VERSION.SDK_INT >= 31 && (t == AudioDeviceInfo.TYPE_BLE_HEADSET || t == AudioDeviceInfo.TYPE_BLE_SPEAKER))) bt = true;
        }
        return wired ? "headphones" : bt ? "bluetooth" : "speaker";
    }

    // ── live cadence ────────────────────────────────────────────────────────────────────────────────────────────────────
    private String activityState() {
        if (Build.VERSION.SDK_INT < 29) return "granted";   // no runtime permission before Android 10
        return getPermissionState("activity") == PermissionState.GRANTED ? "granted" : "denied";
    }

    @PluginMethod
    public void startCadence(PluginCall call) {
        if (!"granted".equals(activityState())) { call.reject("activity permission"); return; }
        SensorManager sm = (SensorManager) getContext().getSystemService(Context.SENSOR_SERVICE);
        Sensor s = sm == null ? null : sm.getDefaultSensor(Sensor.TYPE_STEP_DETECTOR);
        if (s == null) { call.reject("no step sensor"); return; }
        if (!listening) { sm.registerListener(this, s, SensorManager.SENSOR_DELAY_NORMAL); listening = true; }
        call.resolve();
    }

    @PluginMethod
    public void stopCadence(PluginCall call) { stopListening(); call.resolve(); }

    private void stopListening() {
        if (!listening) return;
        SensorManager sm = (SensorManager) getContext().getSystemService(Context.SENSOR_SERVICE);
        if (sm != null) sm.unregisterListener(this);
        listening = false;
        synchronized (steps) { steps.clear(); }
    }

    @Override public void onSensorChanged(SensorEvent e) {
        long ms = e.timestamp / 1000000L;
        synchronized (steps) {
            steps.add(ms);
            while (!steps.isEmpty() && ms - steps.get(0) > 10000) steps.remove(0);
        }
    }
    @Override public void onAccuracyChanged(Sensor s, int a) { }

    /** steps a minute from the median gap of the last 10 s, null with fewer than 4 steps or none in the last 4 s */
    private Integer cadence() {
        synchronized (steps) {
            if (steps.size() < 4) return null;
            long now = android.os.SystemClock.elapsedRealtimeNanos() / 1000000L;
            if (now - steps.get(steps.size() - 1) > 4000) return null;
            long[] gaps = new long[steps.size() - 1];
            for (int i = 1; i < steps.size(); i++) gaps[i - 1] = steps.get(i) - steps.get(i - 1);
            Arrays.sort(gaps);
            long med = gaps[gaps.length / 2];
            return med > 0 ? (int) Math.round(60000.0 / med) : null;
        }
    }

    @PluginMethod
    public void requestActivity(PluginCall call) {
        if (Build.VERSION.SDK_INT < 29) { JSObject r = new JSObject(); r.put("state", "granted"); call.resolve(r); return; }
        requestPermissionForAlias("activity", call, "activityCallback");
    }
    @PermissionCallback
    private void activityCallback(PluginCall call) { JSObject r = new JSObject(); r.put("state", activityState()); call.resolve(r); }

    // ── Health Connect (Android 14+, framework API) ─────────────────────────────────────────────────────────────────────
    private String healthState() {
        if (Build.VERSION.SDK_INT < 34) return "unavailable";
        for (String p : HEALTH) if (getContext().checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) return "denied";
        return "granted";
    }

    @PluginMethod
    public void requestHealth(PluginCall call) {
        if (Build.VERSION.SDK_INT < 34) { JSObject r = new JSObject(); r.put("state", "unavailable"); call.resolve(r); return; }
        requestPermissionForAlias("health", call, "healthCallback");
    }
    @PermissionCallback
    private void healthCallback(PluginCall call) { JSObject r = new JSObject(); r.put("state", healthState()); call.resolve(r); }

    @PluginMethod
    public void openHealthSettings(PluginCall call) {
        try {
            Intent i = new Intent(Build.VERSION.SDK_INT >= 34 ? "android.health.connect.action.HEALTH_HOME_SETTINGS" : "androidx.health.ACTION_HEALTH_CONNECT_SETTINGS");
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) { call.reject("Health Connect settings are not available"); }
    }

    private JSObject heartRate() throws Exception {
        if (Build.VERSION.SDK_INT < 34) return null;
        android.health.connect.HealthConnectManager hc = getContext().getSystemService(android.health.connect.HealthConnectManager.class);
        if (hc == null) return null;
        Instant end = Instant.now(), start = end.minusSeconds(30 * 60);
        android.health.connect.TimeInstantRangeFilter range = new android.health.connect.TimeInstantRangeFilter.Builder().setStartTime(start).setEndTime(end).build();
        android.health.connect.ReadRecordsRequestUsingFilters<android.health.connect.datatypes.HeartRateRecord> req =
            new android.health.connect.ReadRecordsRequestUsingFilters.Builder<>(android.health.connect.datatypes.HeartRateRecord.class)
                .setTimeRangeFilter(range).setPageSize(50).build();
        final Object[] box = new Object[1];
        final CountDownLatch latch = new CountDownLatch(1);
        hc.readRecords(req, io2, new OutcomeReceiver<android.health.connect.ReadRecordsResponse<android.health.connect.datatypes.HeartRateRecord>, android.health.connect.HealthConnectException>() {
            @Override public void onResult(android.health.connect.ReadRecordsResponse<android.health.connect.datatypes.HeartRateRecord> r) { box[0] = r.getRecords(); latch.countDown(); }
            @Override public void onError(android.health.connect.HealthConnectException e) { latch.countDown(); }
        });
        // the answer comes on io2: this method runs on io and waits for it
        if (!latch.await(4, TimeUnit.SECONDS)) return null;
        @SuppressWarnings("unchecked") List<android.health.connect.datatypes.HeartRateRecord> recs = (List<android.health.connect.datatypes.HeartRateRecord>) box[0];
        if (recs == null) return null;
        Instant best = null; long bpm = 0;
        for (android.health.connect.datatypes.HeartRateRecord rec : recs) {
            for (android.health.connect.datatypes.HeartRateRecord.HeartRateSample s : rec.getSamples()) {
                if (best == null || s.getTime().isAfter(best)) { best = s.getTime(); bpm = s.getBeatsPerMinute(); }
            }
        }
        if (best == null) return null;
        JSObject o = new JSObject();
        o.put("bpm", bpm);
        o.put("ageSec", Math.max(0, (end.toEpochMilli() - best.toEpochMilli()) / 1000));
        return o;
    }

    private Long stepsToday() throws Exception {
        if (Build.VERSION.SDK_INT < 34) return null;
        android.health.connect.HealthConnectManager hc = getContext().getSystemService(android.health.connect.HealthConnectManager.class);
        if (hc == null) return null;
        Instant start = LocalDate.now().atStartOfDay(ZoneId.systemDefault()).toInstant(), end = Instant.now();
        android.health.connect.TimeInstantRangeFilter range = new android.health.connect.TimeInstantRangeFilter.Builder().setStartTime(start).setEndTime(end).build();
        android.health.connect.AggregateRecordsRequest<Long> req = new android.health.connect.AggregateRecordsRequest.Builder<Long>(range)
            .addAggregationType(android.health.connect.datatypes.StepsRecord.STEPS_COUNT_TOTAL).build();
        final Long[] box = new Long[1];
        final CountDownLatch latch = new CountDownLatch(1);
        hc.aggregate(req, io2, new OutcomeReceiver<android.health.connect.AggregateRecordsResponse<Long>, android.health.connect.HealthConnectException>() {
            @Override public void onResult(android.health.connect.AggregateRecordsResponse<Long> r) { box[0] = r.get(android.health.connect.datatypes.StepsRecord.STEPS_COUNT_TOTAL); latch.countDown(); }
            @Override public void onError(android.health.connect.HealthConnectException e) { latch.countDown(); }
        });
        if (!latch.await(4, TimeUnit.SECONDS)) return null;
        return box[0];
    }

    @Override
    protected void handleOnPause() { super.handleOnPause(); }   // the step listener keeps running in the background while music plays (stopCadence ends it)

    @Override
    protected void handleOnDestroy() { stopListening(); super.handleOnDestroy(); }
}
