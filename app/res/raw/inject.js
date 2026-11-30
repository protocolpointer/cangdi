/*
 * Injected into the DeepSeek demo page (via WebView.evaluateJavascript).
 *
 *   1. blob download bridge - needs window.DeepSeekDemoBridge
 *   2. microphone compatibility - retries getUserMedia with relaxed constraints
 */
(function () {
  // ---- blob download bridge (needs the native side) ---------------------------
  if (window.__dsDemoBridgeInstalled) return;
  var BRIDGE = window.DeepSeekDemoBridge;
  if (!BRIDGE) return;
  window.__dsDemoBridgeInstalled = true;

  // 64 KB keeps individual bridge calls small; large strings crossing the JS/Java
  // boundary are the usual source of silent truncation.
  var CHUNK = 64 * 1024;

  function report(message) {
    try {
      if (BRIDGE.report) BRIDGE.report(String(message));
    } catch (ignored) {}
  }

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
        if (!id) throw new Error('bridge.begin 被拒绝');

        var offset = 0;
        function next() {
          if (offset >= blob.size) {
            var saved = BRIDGE.finish(id);
            window.__dsDemoLastSaved = saved;
            return saved;
          }
          var part = blob.slice(offset, Math.min(offset + CHUNK, blob.size));
          offset += CHUNK;
          return sliceToBase64(part)
            .then(function (b64) {
              BRIDGE.chunk(id, b64);
              return next();
            })
            .catch(function (error) {
              try {
                BRIDGE.abort(id);
              } catch (ignored) {}
              throw error;
            });
        }
        return next();
      })
      .catch(function (error) {
        window.__dsDemoLastSaved = 'error: ' + (error && error.message);
        report('导出失败：' + (error && error.message));
        try {
          console.error('[bridge] save failed', error);
        } catch (ignored) {}
      });
  }

  window.__dsDemoSaveBlob = saveBlob;

  function isBlobDownload(el) {
    try {
      var href = el.href || '';
      return !!el.download && href.indexOf('blob:') === 0;
    } catch (ignored) {
      return false;
    }
  }

  var originalClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    try {
      if (isBlobDownload(this)) {
        saveBlob(this.href, this.getAttribute('download'));
        return;
      }
    } catch (ignored) {}
    return originalClick.apply(this, arguments);
  };

  // ---- microphone compatibility ----------------------------------------------
  // The demo asks for echoCancellation / noiseSuppression / channelCount. Some
  // WebView builds answer NotReadableError when those cannot be satisfied, so
  // retry once with plain defaults before giving up.
  function installMediaCompat() {
    try {
      var md = navigator.mediaDevices;
      if (!md || typeof md.getUserMedia !== 'function') {
        report('mediaDevices 不可用');
        return;
      }
      var original = md.getUserMedia.bind(md);
      md.getUserMedia = function (constraints) {
        return original(constraints).catch(function (error) {
          var name = error && error.name;
          var retryable = name === 'NotReadableError' || name === 'OverconstrainedError'
            || name === 'NotSupportedError' || name === 'AbortError';
          if (!retryable) {
            report('getUserMedia 失败：' + name + ' / ' + (error && error.message));
            throw error;
          }
          report('首次失败（' + name + '），改用默认音频参数重试');
          return original({ audio: true }).then(function (stream) {
            report('麦克风已打开（兼容模式）');
            return stream;
          }, function (second) {
            report('重试仍失败：' + (second && second.name) + ' / ' + (second && second.message));
            throw second;
          });
        });
      };
    } catch (e) {
      report('音频兼容层安装失败：' + (e && e.message));
    }
  }
  installMediaCompat();
})();
