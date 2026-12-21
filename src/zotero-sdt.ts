// Local document processing. Every worker belongs to one iframe/document.
export function createSDTProvider(buffer: ArrayBuffer, sourceHash: string) {
  const base = new URL('./zotero-engine/document-worker/', location.href);
  let worker: Worker | undefined;
  let pack: Promise<unknown> | undefined;
  let cancel: (() => void) | undefined;
  function dispose() { cancel?.(); worker?.terminate(); worker = undefined; }
  window.addEventListener('pagehide', dispose, { once: true });
  return ({ onProgress }: { onProgress?: (progress: number) => void } = {}) => {
    if (pack) return pack;
    pack = new Promise((resolve, reject) => {
      const timer = setTimeout(() => fail(Error('La preparación del modo lector ha excedido el tiempo disponible.')), 120000);
      const fail = (error: Error) => { clearTimeout(timer); worker?.terminate(); worker = undefined; pack = undefined; reject(error); };
      cancel = () => fail(Error('Preparación cancelada.'));
      worker = new Worker(new URL('worker.js', base));
      worker.onerror = event => { event.preventDefault(); fail(Error('No se pudo cargar el procesador del modo lector.')); };
      worker.onmessage = async ({ data: message }) => {
        if (message.progressID) { onProgress?.(message.data.progress); return; }
        if (message.responseID === 1) {
          if (message.error || !message.data?.buf) { console.error('SDT worker:', message.error); fail(Error('No se pudo preparar la lectura de este PDF.')); return; }
          clearTimeout(timer); cancel = undefined;
          resolve({ ok: true, bytes: message.data.buf, packVersion: 1, schemaMajorVersion: 1 });
          worker?.terminate(); worker = undefined;
          return;
        }
        if (!message.id || !worker) return;
        try {
          let path: string;
          switch (message.action) {
            case 'FetchBuiltInCMap': path = `cmaps/${message.data}.bcmap`; break;
            case 'FetchStandardFontData': path = `standard_fonts/${message.data}`; break;
            case 'FetchWasm': path = `wasm/${message.data}`; break;
            case 'FetchData': path = message.data; break;
            default: throw Error('Recurso del procesador no soportado.');
          }
          const url = new URL(path, base);
          if (!url.href.startsWith(base.href)) throw Error('Ruta de recurso no válida.');
          const response = await fetch(url);
          if (!response.ok) throw Error(`Recurso de lectura no disponible (${response.status}).`);
          const bytes = new Uint8Array(await response.arrayBuffer());
          worker?.postMessage({ responseID: message.id, data: message.action === 'FetchBuiltInCMap' ? { isCompressed: true, cMapData: bytes } : bytes });
        } catch { worker?.postMessage({ responseID: message.id, data: null }); }
      };
      // SDT requires a 128-bit hexadecimal source ID. Use the prefix of the
      // original SHA-256; server annotation validation retains the full digest.
      const bytes = buffer.slice(0);
      worker.postMessage({ id: 1, action: 'getStructuredDocumentText', data: { buf: bytes, contentType: 'application/pdf', sourceHash: sourceHash.slice(0, 32), reportProgress: true } }, [bytes]);
    });
    return pack;
  };
}
