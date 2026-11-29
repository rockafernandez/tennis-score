/* Shared with WatchPageBridge.java. BLE only: no server or external relay. */
(function (root) {
  "use strict";
  const SERVICE = "7b9e1000-52b6-4b5a-a913-68233db01104";
  const EVENT = "7b9e1001-52b6-4b5a-a913-68233db01104";
  const ACK = "7b9e1002-52b6-4b5a-a913-68233db01104";
  function decodeEvent(value) {
    const text = new TextDecoder().decode(value);
    const match = /^([0-9a-f]{12}):(p[12])$/.exec(text);
    return match ? { id: match[1], player: match[2] } : null;
  }
  class Watch4Link {
    constructor({ bluetooth, onPoint, onStatus }) {
      this.bluetooth = bluetooth;
      this.onPoint = onPoint;
      this.onStatus = onStatus;
      this.device = null;
      this.events = null;
      this.ack = null;
      this.connected = false;
      this.connecting = false;
      this.queue = Promise.resolve();
      this.generation = 0;
      this.onEvent = (event) => {
        // Copy the DataView because the browser can reuse its notification buffer.
        const bytes = new Uint8Array(event.target.value.byteLength);
        bytes.set(new Uint8Array(event.target.value.buffer, event.target.value.byteOffset, event.target.value.byteLength));
        const generation = this.generation;
        this.queue = this.queue.then(() => generation === this.generation ? this.receive(bytes) : undefined).catch(error => {
          console.error("Watch4 receipt failed", error);
          this.onStatus("Punto sin confirmar: revisa el marcador y reconecta", this.connected);
        });
      };
      this.onDisconnect = () => this.cleanup("Reloj desconectado. Toca CONECTAR WATCH4");
    }
    cleanup(message) {
      this.generation++;
      if (this.events) this.events.removeEventListener("characteristicvaluechanged", this.onEvent);
      if (this.device) this.device.removeEventListener("gattserverdisconnected", this.onDisconnect);
      this.events = null;
      this.ack = null;
      this.connected = false;
      this.connecting = false;
      this.onStatus(message, false);
    }
    disconnect() {
      const device = this.device;
      this.cleanup("Desconectado");
      if (device?.gatt?.connected) device.gatt.disconnect();
    }
    async connect() {
      if (this.connecting) return;
      if (this.connected) { this.disconnect(); return; }
      if (!this.bluetooth) {
        this.onStatus("Usa Chrome en Android con Bluetooth. Este navegador no admite la conexión.", false);
        return;
      }
      this.connecting = true;
      this.onStatus("Selecciona tu Watch4; abre Conectar página en el reloj", false);
      try {
        this.device = await this.bluetooth.requestDevice({ filters: [{ services: [SERVICE] }] });
        this.device.addEventListener("gattserverdisconnected", this.onDisconnect);
        const server = await this.device.gatt.connect();
        const service = await server.getPrimaryService(SERVICE);
        this.ack = await service.getCharacteristic(ACK);
        this.events = await service.getCharacteristic(EVENT);
        this.events.addEventListener("characteristicvaluechanged", this.onEvent);
        await this.events.startNotifications();
        this.connected = true;
        this.onStatus("Watch4 conectado · una pulsación: tú · dos: rival", true);
      } catch (error) {
        const device = this.device;
        this.cleanup(error.name === "NotFoundError" ? "Conexión cancelada. Puedes volver a intentarlo."
          : "No se pudo conectar. Abre Conectar página en el reloj y vuelve a intentarlo.");
        if (device?.gatt?.connected) device.gatt.disconnect();
      } finally { this.connecting = false; }
    }
    async receive(bytes) {
      const event = decodeEvent(bytes);
      const ack = this.ack;
      if (!event || !this.connected || !ack) return;
      // onPoint must persist the score and receipt before acknowledging.
      const accepted = await this.onPoint(event);
      await ack.writeValueWithResponse(new TextEncoder().encode(`${accepted ? "A" : "N"}:${event.id}`));
      this.onStatus(accepted ? "Punto confirmado en el marcador ✓" : "Abre un partido activo y mantén esta página visible", true);
    }
  }
  root.Watch4Link = Watch4Link;
  if (typeof module !== "undefined") module.exports = { Watch4Link, decodeEvent, SERVICE, EVENT, ACK };
})(typeof globalThis !== "undefined" ? globalThis : window);
