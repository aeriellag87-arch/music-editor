// in-page capture of everything the app plays (realtime AudioContext only), as webm/opus via MediaRecorder
(() => {
  const orig = AudioNode.prototype.connect;
  window.__cap = { chunks: [], start: 0, rec: null };
  AudioNode.prototype.connect = function (dest, ...rest) {
    const r = orig.call(this, dest, ...rest);
    try {
      if (dest instanceof AudioDestinationNode && this.context instanceof AudioContext) {
        const ctx = this.context;
        if (!ctx.__tap) {
          ctx.__tap = ctx.createMediaStreamDestination();
          ctx.__tap.channelCount = 2;
          const rec = new MediaRecorder(ctx.__tap.stream, {
            mimeType: 'audio/webm;codecs=opus',
            audioBitsPerSecond: 256000,
          });
          rec.ondataavailable = (e) => e.data.size && __cap.chunks.push(e.data);
          rec.onstart = () => (__cap.start = Date.now());
          rec.start(1000);
          __cap.rec = rec;
        }
        orig.call(this, ctx.__tap);
      }
    } catch (e) {
      console.error('capture', e);
    }
    return r;
  };
  window.__capStop = () =>
    new Promise((res) => {
      const rec = __cap.rec;
      if (!rec) return res(null);
      rec.onstop = async () => {
        const b = new Blob(__cap.chunks, { type: 'audio/webm' });
        const buf = new Uint8Array(await b.arrayBuffer());
        let s = '';
        for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
        res({ start: __cap.start, b64: btoa(s) });
      };
      rec.stop();
    });
})();
