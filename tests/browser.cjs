const {chromium} = require('../frontend/node_modules/playwright');
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {mkdtempSync, mkdirSync, rmSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {resolve, join} = require('node:path');
const {setTimeout: sleep} = require('node:timers/promises');
const net = require('node:net');

async function freePort() {
  const listener = net.createServer();
  await new Promise((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', resolve);
  });
  const {port} = listener.address();
  await new Promise(resolve => listener.close(resolve));
  return port;
}

(async()=>{
  const temp = mkdtempSync(join(tmpdir(), 'mathbot-browser-'));
  const out = process.argv[2] ? resolve(process.argv[2]) : temp;
  mkdirSync(out, {recursive:true});
  const root = resolve(__dirname, '..');
  const port = await freePort();
  const prefix = 'http://127.0.0.1:'+port;
  const server = spawn(join(root,'start.sh'), [], {
    cwd:root, stdio:['ignore','ignore','pipe'],
    env:{...process.env,MATHBOT_PORT:String(port),MATHBOT_CONFIG:join(temp,'settings.json')},
  });
  let serverErrors = '';
  server.stderr.on('data', chunk=>serverErrors += chunk);
  let browser;
  try {
    const deadline = Date.now() + 6000;
    while (!await fetch(prefix+'/api/status').then(response=>response.ok).catch(()=>false)) {
      if (server.exitCode !== null || Date.now() >= deadline) throw new Error(serverErrors || 'Servicio sin respuesta');
      await sleep(120);
    }
    browser = await chromium.launch({channel:'chrome', headless:true});
    const page = await browser.newPage({viewport:{width:1440,height:1010},acceptDownloads:true});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('response', response => {if(response.status()>=400) errors.push(response.url()+': '+response.status())});
    await page.goto(prefix);
    await page.getByText('Conectado', {exact:true}).waitFor();
    await page.getByText('Punto de herramienta', {exact:true}).waitFor();
    await page.screenshot({path:out+'/panel.png',fullPage:true});
    const nav = (name) => page.getByRole('navigation').getByRole('button',{name,exact:true}).click();
    await page.getByRole('button',{name:'Lateral',exact:true}).click();
    await page.getByRole('img',{name:'Altura de muñeca, herramienta y papel'}).waitFor();
    await nav('Hardware');
    await page.getByRole('textbox',{name:'Editor JSON'}).waitFor();
    await nav('Calibración');
    await page.getByLabel('Confirmo la postura de referencia').check();
    await page.getByRole('button',{name:'Establecer referencia',exact:true}).click();
    await page.getByRole('button',{name:'Probar con movimientos pequeños'}).click();
    await page.getByLabel('Confirmo los sentidos de los ejes y el retorno a la referencia').check();
    await page.getByRole('button',{name:'Validar referencia',exact:true}).click();
    await page.getByRole('button',{name:'Probar aproximación lenta',exact:true}).click();
    await page.waitForFunction(async()=>{
      const s = await (await fetch('/api/status')).json();
      return !s.busy && s.activity === 'Prueba del TCP' && Math.abs(s.pose[2]) < .01;
    }, null, {timeout:15000});
    await page.getByLabel('Confirmo que comprobé el TCP y el primer contacto en simulación').check();
    await page.getByRole('button',{name:'Validar TCP',exact:true}).click();
    await page.getByRole('button',{name:'Probar línea corta',exact:true}).click();
    await page.getByRole('button',{name:'Retirar a reposo',exact:true}).click();
    await page.waitForFunction(async()=>{
      const s = await (await fetch('/api/status')).json();
      return !s.busy && s.activity === 'Control manual' && Math.abs(s.q[3]-115) < .01;
    }, null, {timeout:20000});
    await nav('Control manual');
    await page.getByRole('button',{name:'Aumentar J1'}).click();
    await page.getByText('1.0 °',{exact:true}).waitFor();
    await nav('Rosa polar');
    await page.getByRole('button',{name:'Optimizar posición y escala',exact:true}).click();
    await page.getByRole('button',{name:'Aplicar propuesta',exact:true}).click();
    await page.getByText('Trayectoria validada en el modelo nominal.',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Animar vista previa',exact:true}).click();
    await page.evaluate(()=>window.scrollTo(0,0));
    await page.screenshot({path:join(out,'rosa.png'),fullPage:true});
    const download = page.waitForEvent('download');
    await page.getByRole('button',{name:'CSV articular',exact:true}).click();
    assert.equal((await download).suggestedFilename(),'rosa_articulaciones.csv');
    await page.getByRole('button',{name:'Ejecutar dibujo simulado',exact:true}).click();
    await page.getByRole('button',{name:'Pausar',exact:true}).click();
    await page.getByRole('button',{name:'Reanudar',exact:true}).click();
    await page.getByText('Dibujando la rosa',{exact:true}).waitFor({timeout:15000});
    await page.getByText('Finalizado',{exact:true}).waitFor({timeout:45000});
    await nav('Calibración');
    await page.getByLabel('Perfil a instalar').selectOption('magnet');
    await page.getByLabel('Brazo libre de carga y cabezal instalado').check();
    await page.getByRole('button',{name:'Confirmar herramienta'}).click();
    await page.getByLabel('Confirmo que comprobé el TCP y el primer contacto en simulación').check();
    await page.getByRole('button',{name:'Validar TCP',exact:true}).click();
    await nav('Clasificación de metales');
    await page.getByLabel('Muestra en la estación').selectOption('steel');
    await page.getByLabel('Confirmo que la muestra es apta para agarre magnético').check();
    await page.getByRole('button',{name:'Previsualizar ciclo',exact:true}).click();
    await page.getByText(/Ciclo validado en simulación/).waitFor();
    await page.getByRole('button',{name:'Ejecutar ciclo simulado',exact:true}).click();
    await page.getByText('Transferencia simulada · sujeción física sin verificar',{exact:true}).waitFor({timeout:45000});
    await page.getByRole('button',{name:'Parada por software',exact:true}).click();
    await page.getByRole('button',{name:'Abrir recuperación'}).click();
    await page.getByLabel('Confirmo que la zona está despejada').check();
    await page.getByRole('button',{name:'Rearmar parada',exact:true}).click();
    await page.getByText('Sin fallo bloqueante.',{exact:true}).waitFor();
    const phone = await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true,deviceScaleFactor:1});
    await phone.goto(prefix);
    await phone.getByText('Conectado',{exact:true}).waitFor();
    await phone.screenshot({path:out+'/movil.png',fullPage:true});
    assert.equal(await phone.evaluate(()=>document.documentElement.scrollWidth===innerWidth),true);
    await phone.getByRole('button',{name:'Abrir navegación',exact:true}).click();
    await phone.getByRole('navigation').getByRole('button',{name:'Control manual',exact:true}).click();
    await phone.getByRole('heading',{name:'Control manual',exact:true}).waitFor();
    assert.deepEqual(errors,[]);
    console.log('Chrome: navegación, vistas, calibración, jog, rosa completa, CSV, pausa, clasificación, parada, rearme y móvil correctos.');
  } finally {
    if (browser) await browser.close();
    if (server.exitCode === null) {
      await new Promise(resolve=>{server.once('close',resolve);server.kill('SIGTERM')});
    }
    rmSync(temp,{recursive:true,force:true});
  }
})().catch(e=>{console.error(e);process.exit(1)});
