export class SerialLink {
  constructor(onLine, onLost) {
    this.onLine = onLine;
    this.onLost = onLost;
  }
  async open() {
    this.port = await navigator.serial.requestPort();
    try {
      await this.port.open({baudRate: 115200, flowControl: "none"});
      this.reader = this.port.readable.getReader();
      this.writer = this.port.writable.getWriter();
      this.readTask = this.read();
      // USB CDC: algunos adaptadores esperan DTR antes de entregar datos.
      // En el UNO, activarlo también puede iniciar el reinicio de conexión.
      await this.port.setSignals?.({dataTerminalReady: true}).catch(() => {});
    } catch (error) {
      await this.close();
      throw error;
    }
  }
  async read() {
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      while (!this.closing) {
        const {value,done} = await this.reader.read();
        if(done) break;
        buffer += decoder.decode(value,{stream:true});
        const lines = buffer.split("\n");
        buffer = lines.pop();
        for(const line of lines) this.onLine(line.trim());
        if(buffer.length > 4096) buffer = "";
      }
    } catch {
      // An unplugged port can reject the pending read.
    } finally {
      this.reader.releaseLock();
      this.reader = null;
      if(!this.closing) this.onLost();
    }
  }
  async send(line) {
    if(!this.writer || this.closing) throw new Error("Puerto cerrado");
    await this.writer.write(new TextEncoder().encode(line));
  }
  async close() {
    this.closing = true;
    await this.reader?.cancel().catch(()=>{});
    await this.readTask;
    this.writer?.releaseLock();
    this.writer = null;
    if(this.port) await this.port.close().catch(()=>{});
    this.port=null;
  }
}
