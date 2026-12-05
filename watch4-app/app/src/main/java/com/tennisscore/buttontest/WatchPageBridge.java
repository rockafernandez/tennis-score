package com.tennisscore.buttontest;

import android.annotation.SuppressLint;
import android.bluetooth.*;
import android.bluetooth.le.*;
import android.content.Context;
import android.os.Build;
import android.os.Handler;
import android.os.ParcelUuid;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Locale;
import java.util.UUID;

/** Local BLE link. One in-flight event; only a browser receipt confirms a point. */
@SuppressLint("MissingPermission")
final class WatchPageBridge {
    static final UUID SERVICE = UUID.fromString("7b9e1000-52b6-4b5a-a913-68233db01104");
    static final UUID EVENT = UUID.fromString("7b9e1001-52b6-4b5a-a913-68233db01104");
    static final UUID ACK = UUID.fromString("7b9e1002-52b6-4b5a-a913-68233db01104");
    static final UUID SCORE = UUID.fromString("7b9e1003-52b6-4b5a-a913-68233db01104");
    private static final UUID CCCD = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");
    interface Listener {
        void status(String text);
        void confirmed(String action);
        void score(ScoreSnapshot snapshot);
        void connection(boolean connected);
    }
    private final Context context;
    private final Handler handler;
    private final Listener listener;
    private BluetoothGattServer server;
    private BluetoothLeAdvertiser advertiser;
    private BluetoothGattCharacteristic events;
    private BluetoothDevice client;
    private boolean subscribed;
    private boolean started;
    private String session = UUID.randomUUID().toString().substring(0, 8);
    private int sequence;
    private String pendingId;
    private String pendingAction;
    private final Runnable timeout;

    WatchPageBridge(Context context, Handler handler, Listener listener) {
        this.context = context; this.handler = handler; this.listener = listener;
        timeout = () -> {
            pendingId = null;
            listener.score(null);
            listener.status("Sin confirmar: revisa la página");
        };
    }
    boolean isStarted() { return started; }

    void start() {
        if (started) return;
        try {
            BluetoothManager manager = (BluetoothManager) context.getSystemService(Context.BLUETOOTH_SERVICE);
            BluetoothAdapter adapter = manager == null ? null : manager.getAdapter();
            if (adapter == null || !adapter.isEnabled()) {
                listener.status("Activa Bluetooth en el reloj"); return;
            }
            advertiser = adapter.getBluetoothLeAdvertiser();
            if (advertiser == null) { listener.status("Este reloj no ofrece BLE servidor"); return; }
            server = manager.openGattServer(context, callback);
            if (server == null) { listener.status("No se pudo abrir Bluetooth"); return; }
            BluetoothGattService service = new BluetoothGattService(SERVICE, BluetoothGattService.SERVICE_TYPE_PRIMARY);
            events = new BluetoothGattCharacteristic(EVENT,
                    BluetoothGattCharacteristic.PROPERTY_NOTIFY, 0);
            events.addDescriptor(new BluetoothGattDescriptor(CCCD,
                    BluetoothGattDescriptor.PERMISSION_READ | BluetoothGattDescriptor.PERMISSION_WRITE));
            service.addCharacteristic(events);
            service.addCharacteristic(new BluetoothGattCharacteristic(ACK,
                    BluetoothGattCharacteristic.PROPERTY_WRITE, BluetoothGattCharacteristic.PERMISSION_WRITE));
            service.addCharacteristic(new BluetoothGattCharacteristic(SCORE,
                    BluetoothGattCharacteristic.PROPERTY_WRITE, BluetoothGattCharacteristic.PERMISSION_WRITE));
            started = true;
            if (!server.addService(service)) { close(); listener.status("No se pudo crear el servicio BLE"); }
            else listener.status("Preparando conexión…");
        } catch (SecurityException | IllegalStateException error) {
            close(); listener.status("Bluetooth no disponible: " + error.getClass().getSimpleName());
        }
    }

    void send(boolean rival) { sendAction(rival ? "p2" : "p1"); }
    void sendUndo() { sendAction("undo"); }
    private void sendAction(String action) {
        if (!subscribed || client == null || server == null) {
            listener.status("En la página toca CONECTAR WATCH4"); return;
        }
        if (pendingId != null) { listener.status("Espera la confirmación anterior"); return; }
        if (sequence == 65535) { session = UUID.randomUUID().toString().substring(0, 8); sequence = 0; }
        pendingId = session + String.format(Locale.ROOT, "%04x", ++sequence);
        pendingAction = action;
        byte[] payload = (pendingId + ":" + action).getBytes(StandardCharsets.US_ASCII);
        boolean sent;
        try {
            if (Build.VERSION.SDK_INT >= 33) {
                sent = server.notifyCharacteristicChanged(client, events, false, payload) == BluetoothStatusCodes.SUCCESS;
            } else {
                events.setValue(payload);
                sent = server.notifyCharacteristicChanged(client, events, false);
            }
        } catch (SecurityException | IllegalStateException error) { sent = false; }
        if (!sent) { pendingId = null; listener.status("No enviado: revisa la conexión"); return; }
        listener.status("undo".equals(action) ? "Deshaciendo…" : "Enviando punto…");
        handler.postDelayed(timeout, 5000);
    }

    private final AdvertiseCallback advertising = new AdvertiseCallback() {
        @Override public void onStartSuccess(AdvertiseSettings settings) {
            handler.post(() -> listener.status("En la página: CONECTAR WATCH4"));
        }
        @Override public void onStartFailure(int error) {
            handler.post(() -> { close(); listener.status("No se pudo anunciar BLE: " + error); });
        }
    };

    private final BluetoothGattServerCallback callback = new BluetoothGattServerCallback() {
        @Override public void onServiceAdded(int status, BluetoothGattService service) {
            handler.post(() -> {
                if (!started || advertiser == null) return;
                if (status != BluetoothGatt.GATT_SUCCESS) { close(); listener.status("Error al crear servicio BLE"); return; }
                try {
                    advertiser.startAdvertising(new AdvertiseSettings.Builder()
                            .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY)
                            .setConnectable(true).setTimeout(0).build(),
                            new AdvertiseData.Builder().addServiceUuid(new ParcelUuid(SERVICE)).build(), advertising);
                } catch (SecurityException | IllegalStateException error) {
                    close(); listener.status("No se pudo anunciar Bluetooth");
                }
            });
        }
        @Override public void onConnectionStateChange(BluetoothDevice device, int status, int newState) {
            handler.post(() -> {
                if (server == null) return;
                if (newState == BluetoothProfile.STATE_CONNECTED && status == BluetoothGatt.GATT_SUCCESS) {
                    if (client != null && !client.equals(device)) { server.cancelConnection(device); return; }
                    client = device; subscribed = false;
                    listener.status("Página conectando…");
                } else if (device.equals(client)) {
                    client = null; subscribed = false;
                    listener.connection(false);
                    listener.score(null);
                    handler.removeCallbacks(timeout);
                    boolean uncertain = pendingId != null;
                    pendingId = null;
                    listener.status(uncertain ? "Sin confirmar: revisa página" : "Desconectado: reconecta en la página");
                }
            });
        }
        @Override public void onDescriptorReadRequest(BluetoothDevice device, int id, int offset,
                                                      BluetoothGattDescriptor descriptor) {
            handler.post(() -> {
                if (server != null) server.sendResponse(device, id,
                        offset == 0 ? BluetoothGatt.GATT_SUCCESS : BluetoothGatt.GATT_INVALID_OFFSET, offset,
                        subscribed ? BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE : BluetoothGattDescriptor.DISABLE_NOTIFICATION_VALUE);
            });
        }
        @Override public void onDescriptorWriteRequest(BluetoothDevice device, int id,
                BluetoothGattDescriptor descriptor, boolean prepared, boolean responseNeeded, int offset, byte[] value) {
            handler.post(() -> {
                if (server == null) return;
                boolean enable = Arrays.equals(value, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE);
                boolean valid = device.equals(client) && CCCD.equals(descriptor.getUuid()) && !prepared && offset == 0
                        && (enable || Arrays.equals(value, BluetoothGattDescriptor.DISABLE_NOTIFICATION_VALUE));
                if (valid) subscribed = enable;
                if (responseNeeded) server.sendResponse(device, id, valid ? BluetoothGatt.GATT_SUCCESS
                        : BluetoothGatt.GATT_REQUEST_NOT_SUPPORTED, 0, null);
                if (valid) {
                    listener.connection(enable);
                    if (!enable) listener.score(null);
                    listener.status(enable ? "Página conectada ✓" : "Página desconectada");
                }
            });
        }
        @Override public void onCharacteristicWriteRequest(BluetoothDevice device, int id,
                BluetoothGattCharacteristic characteristic, boolean prepared, boolean responseNeeded, int offset, byte[] value) {
            byte[] copy = value.clone();
            handler.post(() -> {
                if (server == null) return;
                boolean sameSession = device.equals(client) && subscribed && !prepared && offset == 0;
                boolean isScore = SCORE.equals(characteristic.getUuid());
                ScoreSnapshot snapshot = isScore && sameSession ? ScoreSnapshot.parse(copy) : null;
                String receipt = new String(copy, StandardCharsets.US_ASCII);
                boolean valid = sameSession && (isScore ? snapshot != null
                        : ACK.equals(characteristic.getUuid()) && receipt.matches("[AN]:[0-9a-f]{12}"));
                if (responseNeeded) server.sendResponse(device, id, valid ? BluetoothGatt.GATT_SUCCESS
                        : BluetoothGatt.GATT_REQUEST_NOT_SUPPORTED, 0, null);
                if (!valid) return;
                if (isScore) { listener.score(snapshot); return; }
                if (pendingId == null || !receipt.substring(2).equals(pendingId)) return;
                handler.removeCallbacks(timeout);
                pendingId = null;
                if (receipt.charAt(0) == 'A') listener.confirmed(pendingAction);
                else listener.status("undo".equals(pendingAction) ? "No se pudo deshacer" : "Punto rechazado: abre el partido");
            });
        }
    };

    void close() {
        started = false; subscribed = false; pendingId = null; client = null;
        handler.removeCallbacks(timeout);
        try {
            if (advertiser != null) advertiser.stopAdvertising(advertising);
            if (server != null) server.close();
        } catch (SecurityException | IllegalStateException ignored) { }
        advertiser = null; server = null;
    }
}
