export function bindCamera({video,placeholder,startButton,stopButton,source,status}) {
  const media = navigator.mediaDevices;
  let stream = null, asking = false, request = 0;

  function release() {
    stream?.getTracks().forEach(track => track.stop());
    stream = video.srcObject = null;
  }

  function render(message) {
    status.textContent = message;
    video.hidden = !stream;
    placeholder.hidden = !!stream;
    startButton.hidden = !!stream;
    startButton.disabled = asking || !media?.getUserMedia;
    stopButton.hidden = !stream;
    source.closest("label").hidden = !stream || source.options.length < 2;
  }

  async function open(deviceId) {
    if (asking || !media?.getUserMedia) return;
    const attempt = ++request;
    asking = true;
    release();
    render("Abriendo cámara…");
    try {
      const next = await media.getUserMedia({
        audio:false,
        video:{
          width:{ideal:1280},height:{ideal:720},
          ...(deviceId ? {deviceId:{exact:deviceId}} : {})
        }
      });
      if (attempt !== request) {
        next.getTracks().forEach(track => track.stop());
        return;
      }
      const track = next.getVideoTracks()[0];
      stream = video.srcObject = next;
      track.addEventListener("ended", () => {
        if (stream !== next) return;
        release();
        render("Se desconectó la cámara.");
      });
      const devices = await media.enumerateDevices().catch(() => []);
      if (attempt !== request) return;
      const cameras = devices.filter(device => device.kind === "videoinput");
      source.replaceChildren(...cameras.map((device,i) =>
        new Option(device.label || `Cámara ${i+1}`,device.deviceId)
      ));
      source.value = track.getSettings().deviceId ?? deviceId ?? "";
      render(stream ? "Cámara en directo." : "Cámara apagada.");
    } catch (error) {
      if (attempt !== request) return;
      release();
      const messages = {
        NotAllowedError:"Permite el acceso a la cámara en el navegador y vuelve a intentar.",
        NotFoundError:"Conecta una cámara o selecciona otra.",
        NotReadableError:"La cámara está ocupada o desconectada."
      };
      render(messages[error.name] ?? "No se pudo abrir la cámara.");
    } finally {
      if (attempt === request) {
        asking = false;
        startButton.disabled = !media?.getUserMedia;
      }
    }
  }

  startButton.addEventListener("click", () => void open());
  source.addEventListener("change", () => void open(source.value));
  const stop = () => {
    ++request;
    asking = false;
    release();
    render("Cámara apagada.");
  };
  stopButton.addEventListener("click",stop);
  window.addEventListener("pagehide",stop);
  render(media?.getUserMedia ? "Cámara apagada." : "Este navegador no ofrece acceso a cámara en esta página.");
}
