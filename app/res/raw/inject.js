/*
 * Injected into the DeepSeek demo page (via WebView.evaluateJavascript).
 *
 * The demo exports history with:
 *   const a = document.createElement('a');
 *   a.href = URL.createObjectURL(blob); a.download = name; a.click();
 * The anchor is detached from the DOM, so a bubble-phase listener never sees it,
 * and Android WebView cannot hand blob: URLs to DownloadManager.
 * We therefore intercept HTMLAnchorElement.prototype.click and stream the blob
 * to the native bridge in chunks.
 */
(function () {
  if (window.__dsDemoBridgeInstalled) return;
  var BRIDGE = window.DeepSeekDemoBridge;
  if (!BRIDGE) return;
  window.__dsDemoBridgeInstalled = true;

  var CHUNK = 256 * 1024;

  function sliceToBase64(blobPart) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        var data = String(reader.result);
        var comma = data.indexOf(',');
        resolve(comma >= 0 ? data.slice(comma + 1) : '');
      };
      reader.onerror = function () {
        reject(reader.error || new Error('read failed'));
      };
      reader.readAsDataURL(blobPart);
    });
  }

  function saveBlob(url, name) {
    return fetch(url)
      .then(function (response) {
        return response.blob();
      })
      .then(function (blob) {
        var id = BRIDGE.begin(name || 'download.bin', blob.type || 'application/octet-stream');
        if (!id) throw new Error('bridge rejected');

        var offset = 0;
        function next() {
          if (offset >= blob.size) {
            var saved = BRIDGE.finish(id);
            window.__dsDemoLastSaved = saved;
            return saved;
          }
          var part = blob.slice(offset, Math.min(offset + CHUNK, blob.size));
          offset += CHUNK;
          return sliceToBase64(part).then(function (b64) {
            BRIDGE.chunk(id, b64);
            return next();
          });
        }
        return next();
      })
      .catch(function (error) {
        window.__dsDemoLastSaved = 'error: ' + (error && error.message);
        try {
          console.error('[bridge] save failed', error);
        } catch (ignored) {}
      });
  }

  var originalClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    try {
      var href = this.href || '';
      if (this.download && href.indexOf('blob:') === 0) {
        saveBlob(href, this.getAttribute('download'));
        return;
      }
    } catch (ignored) {}
    return originalClick.apply(this, arguments);
  };
})();
