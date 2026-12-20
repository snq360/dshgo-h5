/* Builda SDK bridge.
   Real contract (SDK 0.42.0): window.Builda.runtime.ready(), Builda.privateKV.get/set,
   Builda.ad.showRewardAd(posId) -> Result {ok, data:{success, transId}}.
   The SDK exposes no load/ready callback; this bridge owns the loading timeout and state.
   Without a host it degrades to localStorage; rewarded ads are never faked:
   unsupported / failed / skipped / timeout means no reward. */
(function () {
  'use strict';
  window.DSHGO = window.DSHGO || {};

  const getHost = () => window.Builda || null;

  const sdk = {
    get present() { return !!getHost(); },
    get storageMode() { const B = getHost(); return B && B.privateKV ? 'sdk' : 'local'; },
    get host() { return getHost(); },

    async init() {
      const B = getHost();
      if (B && B.runtime && typeof B.runtime.ready === 'function') {
        try { await B.runtime.ready(); } catch (e) { /* local fallback continues */ }
      }
      return this;
    },

    async kvGet(key) {
      const B = getHost();
      if (B && B.privateKV && typeof B.privateKV.get === 'function') {
        try {
          const r = await B.privateKV.get(key);
          if (r.ok && r.data != null) {
            return typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
          }
        } catch (e) { /* fall through to local */ }
      }
      const raw = localStorage.getItem(key);
      return raw === null ? null : JSON.parse(raw);
    },

    async kvSet(key, value) {
      const B = getHost();
      const serialized = JSON.stringify(value);
      if (B && B.privateKV && typeof B.privateKV.set === 'function') {
        try {
          const r = await B.privateKV.set(key, serialized);
          if (r.ok) return;
        } catch (e) { /* fall through to local */ }
      }
      localStorage.setItem(key, serialized);
    },

    iap: {
      get supported() {
        const B = getHost();
        return !!(B && B.iap && typeof B.iap.showPayPanel === 'function');
      },
      get reason() {
        if (this.supported) return '';
        return '当前宿主未提供 Builda 内购接口；余额为本地演示数据，不生成真实订单或支付回调。';
      }
    },

    ad: {
      get supported() {
        const B = getHost();
        return !!(B && B.ad && typeof B.ad.showRewardAd === 'function');
      },
      get reason() {
        if (this.supported) return '';
        return '未检测到 Builda SDK 激励视频接口；奖励入口为不可用状态，不模拟广告播放或奖励发放。';
      },

      async showRewarded(posId, opts) {
        const B = getHost();
        const slot = posId || 'dshgo_quota';
        const timeoutMs = (opts && opts.timeoutMs) || 12000;
        if (!this.supported) {
          return { supported: false, outcome: 'unsupported', reason: this.reason };
        }

        let timer;
        const timeoutPromise = new Promise((resolve) => {
          timer = setTimeout(() => resolve({ __timeout: true }), timeoutMs);
        });

        try {
          const r = await Promise.race([B.ad.showRewardAd(slot, { timeoutMs }), timeoutPromise]);
          clearTimeout(timer);

          if (r && r.__timeout) {
            return { supported: true, outcome: 'timeout', reason: `广告加载超过 ${timeoutMs / 1000} 秒，已取消，未发放奖励。` };
          }
          if (r.ok && r.data && r.data.success) {
            return { supported: true, outcome: 'earned', transId: r.data.transId };
          }
          if (!r.ok) {
            const busy = r.error && r.error.code === 'BUSY';
            return {
              supported: true,
              outcome: busy ? 'busy' : 'failed',
              reason: busy ? '已有一个广告请求进行中，请稍候再试。'
                : ((r.error && r.error.message) || '广告加载失败或宿主不可用，未发放奖励。')
            };
          }
          return { supported: true, outcome: 'skipped', reason: '广告未完整观看，未发放奖励。' };
        } catch (e) {
          clearTimeout(timer);
          return { supported: true, outcome: 'failed', reason: String((e && e.message) || e) };
        }
      }
    }
  };

  window.DSHGO.sdk = sdk;
})();
