package com.tennisscore.buttontest;

import android.app.Activity;
import android.Manifest;
import android.content.pm.PackageManager;
import android.view.WindowManager;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.util.Log;
import android.view.Gravity;
import android.view.KeyEvent;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

public final class MainActivity extends Activity {
    private static final String TAG = "TennisButtonTest";
    private final PressTracker press = new PressTracker();
    private final TapTracker taps = new TapTracker();
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable resolveSingle = this::resolvePendingSingle;
    private WatchPageBridge bridge;
    private TextView connection;
    private TextView scores;
    private TextView result;
    private TextView detail;
    private Button undoButton;
    private Button connectButton;
    private ScoreSnapshot snapshot;
    private boolean pageConnected;
    private OnBackInvokedCallback backCallback;
    private int me;
    private int rival;
    private String input = "Press the Back button";

    @Override
    protected void onCreate(Bundle savedState) {
        super.onCreate(savedState);
        if (savedState != null) {
            me = savedState.getInt("me");
            rival = savedState.getInt("rival");
            input = savedState.getString("input", input);
        }
        LinearLayout screen = new LinearLayout(this);
        screen.setOrientation(LinearLayout.VERTICAL);
        screen.setGravity(Gravity.CENTER);
        screen.setBackgroundColor(Color.BLACK);
        int padding = (int) (24 * getResources().getDisplayMetrics().density);
        screen.setPadding(padding, 0, padding, 0);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        scores = new TextView(this);
        scores.setTextColor(Color.WHITE);
        scores.setTextSize(26);
        scores.setGravity(Gravity.CENTER);
        screen.addView(scores);

        detail = new TextView(this);
        detail.setTextColor(Color.LTGRAY);
        detail.setTextSize(11);
        detail.setGravity(Gravity.CENTER);
        screen.addView(detail);

        result = new TextView(this);
        result.setTextColor(Color.WHITE);
        result.setTextSize(12);
        result.setGravity(Gravity.CENTER);
        screen.addView(result);

        connection = new TextView(this);
        connection.setTextColor(Color.LTGRAY);
        connection.setTextSize(12);
        connection.setGravity(Gravity.CENTER);
        connection.setText("Solo prueba local");
        connection.setMaxLines(2);
        screen.addView(connection);
        bridge = new WatchPageBridge(this, handler, new WatchPageBridge.Listener() {
            public void status(String text) { connection.setText(text); Log.i(TAG, "BLE " + text); }
            public void confirmed(String action) {
                if ("undo".equals(action)) {
                    input = "Marcador corregido ✓";
                    vibrate(new long[]{0, 50, 70, 50, 70, 50});
                } else {
                    boolean rivalPoint = "p2".equals(action);
                    input = rivalPoint ? "Punto rival ✓" : "Tu punto ✓";
                    vibrate(rivalPoint);
                }
                updateResult();
            }
            public void score(ScoreSnapshot value) { snapshot = value; updateResult(); }
            public void connection(boolean connected) {
                pageConnected = connected;
                if (!connected) snapshot = null;
                updateResult();
            }
        });
        connectButton = smallButton("Conectar página");
        connectButton.setOnClickListener(view -> connectPage());
        screen.addView(connectButton);
        undoButton = smallButton("↶ Deshacer");
        undoButton.setOnClickListener(view -> {
            if (pageConnected && snapshot != null && snapshot.canUndo) bridge.sendUndo();
        });
        screen.addView(undoButton);
        Button exit = smallButton("Salir");
        exit.setOnClickListener(view -> finish());
        screen.addView(exit);
        setContentView(screen);
        updateResult();

        if (Build.VERSION.SDK_INT >= 33) {
            backCallback = this::recordCallback;
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, backCallback);
        }
        Log.i(TAG, "Opened single/double test (350 ms), Android " + Build.VERSION.SDK_INT);
    }

    private Button smallButton(String label) {
        Button button = new Button(this);
        button.setText(label);
        button.setTextSize(11);
        int target = (int) (44 * getResources().getDisplayMetrics().density);
        button.setMinHeight(target);
        button.setMinimumHeight(target);
        return button;
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        int key = event.getKeyCode();
        String phase = event.getAction() == KeyEvent.ACTION_DOWN ? "press"
                : event.getAction() == KeyEvent.ACTION_UP ? "release" : "other";
        Log.i(TAG, "key=" + KeyEvent.keyCodeToString(key) + " phase=" + phase
                + " repeat=" + event.getRepeatCount() + " canceled=" + event.isCanceled()
                + " downTime=" + event.getDownTime() + " eventTime=" + event.getEventTime());
        if (key != KeyEvent.KEYCODE_BACK && key != KeyEvent.KEYCODE_STEM_1
                && key != KeyEvent.KEYCODE_STEM_2 && key != KeyEvent.KEYCODE_STEM_3) {
            return super.dispatchKeyEvent(event);
        }
        if (event.getAction() == KeyEvent.ACTION_DOWN) {
            press.down(key, event.getDownTime(), event.getRepeatCount(), event.isCanceled());
        } else if (event.getAction() == KeyEvent.ACTION_UP) {
            long duration = press.up(key, event.getEventTime(), event.getDownTime(), event.isCanceled());
            if (duration >= 0) {
                recordTap("key=" + KeyEvent.keyCodeToString(key) + " duration=" + duration + " ms");
            } else {
                Log.i(TAG, "Release ignored: canceled, unmatched, or invalid timing");
            }
        }
        return true;
    }

    @Override
    public void onBackPressed() { recordCallback(); }

    private void recordCallback() {
        press.clear();
        Log.i(TAG, "key=unavailable phase=callback duration=unavailable");
        recordTap("Back callback");
    }

    private void recordTap(String source) {
        long now = SystemClock.uptimeMillis();
        handler.removeCallbacks(resolveSingle);
        int outcome = taps.tap(now);
        if (outcome != TapTracker.NONE) award(outcome);
        if (taps.pending()) {
            input = "Waiting for second press…";
            updateResult();
            handler.postDelayed(resolveSingle, taps.remaining(now));
        }
        Log.i(TAG, "Completed input: " + source + " time=" + now
                + " pending=" + taps.pending());
    }

    private void resolvePendingSingle() {
        long now = SystemClock.uptimeMillis();
        int outcome = taps.expire(now);
        if (outcome != TapTracker.NONE) award(outcome);
        if (taps.pending()) handler.postDelayed(resolveSingle, taps.remaining(now));
    }

    private void award(int outcome) {
        boolean isDouble = outcome == TapTracker.DOUBLE;
        if (bridge.isStarted()) { bridge.send(isDouble); return; }
        recordConfirmed(isDouble);
    }

    private void recordConfirmed(boolean isDouble) {
        if (isDouble) rival++; else me++;
        input = isDouble ? "Double · Rival +1" : "Single · Me +1";
        Log.i(TAG, input + " Me=" + me + " Rival=" + rival);
        updateResult();
        vibrate(isDouble);
    }

    private void connectPage() {
        if (Build.VERSION.SDK_INT >= 31 && (checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED
                || checkSelfPermission(Manifest.permission.BLUETOOTH_ADVERTISE) != PackageManager.PERMISSION_GRANTED)) {
            requestPermissions(new String[]{Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_ADVERTISE}, 42);
        } else bridge.start();
    }

    @Override
    public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(request, permissions, results);
        if (request == 42) {
            if (results.length == 2 && results[0] == PackageManager.PERMISSION_GRANTED && results[1] == PackageManager.PERMISSION_GRANTED) bridge.start();
            else connection.setText("Permite dispositivos cercanos para conectar");
        }
    }

    private void vibrate(boolean isLong) {
        vibrate(isLong ? new long[]{0, 45, 90, 45} : new long[]{0, 45});
    }

    private void vibrate(long[] pattern) {
        Vibrator vibrator = (Vibrator) getSystemService(VIBRATOR_SERVICE);
        if (vibrator != null && vibrator.hasVibrator()) {
            vibrator.vibrate(VibrationEffect.createWaveform(pattern, -1));
        }
    }

    @Override
    protected void onPause() {
        press.clear();
        handler.removeCallbacks(resolveSingle);
        if (taps.pending()) {
            taps.clear();
            input = "Pending press canceled";
            Log.i(TAG, "Pending single canceled: app paused");
            updateResult();
        }
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        bridge.close();
        handler.removeCallbacks(resolveSingle);
        if (Build.VERSION.SDK_INT >= 33 && backCallback != null) {
            getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(backCallback);
        }
        super.onDestroy();
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        state.putInt("me", me);
        state.putInt("rival", rival);
        state.putString("input", input);
    }

    private void updateResult() {
        connectButton.setVisibility(pageConnected ? android.view.View.GONE : android.view.View.VISIBLE);
        undoButton.setVisibility(pageConnected ? android.view.View.VISIBLE : android.view.View.GONE);
        undoButton.setEnabled(pageConnected && snapshot != null && snapshot.canUndo);
        if (snapshot == null || snapshot.phase == 0) {
            scores.setText("– : –");
            detail.setText(pageConnected ? "Esperando marcador" :
                    (bridge.isStarted() ? "Marcador sin conexión" : "Prueba: " + me + " : " + rival));
        } else if (snapshot.phase == 4) {
            scores.setText(snapshot.sets1 + " : " + snapshot.sets2);
            detail.setText(snapshot.indicator == 1 ? "Ganaste el partido" : "Ganó tu rival");
        } else {
            scores.setText(snapshot.points1 + " : " + snapshot.points2);
            String serving = snapshot.indicator == 1 ? "Tú al saque" : "Rival al saque";
            String phase = snapshot.phase == 2 ? "Tie-break · " : snapshot.phase == 3 ? "Súper tie-break · " : "";
            String games = snapshot.phase == 3 ? "" : "Games " + snapshot.games1 + "–" + snapshot.games2 + "  ·  ";
            detail.setText(games + "Sets " + snapshot.sets1 + "–" + snapshot.sets2 + "\n" + phase + serving);
        }
        result.setText(input);
    }
}
