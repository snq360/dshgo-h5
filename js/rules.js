/* Pure quota / wallet rules, no DOM or network access. Shared by the controller and smoke tests. */
(function () {
  'use strict';
  window.DSHGO = window.DSHGO || {};

  const FREE_DAILY = 10;
  const BONUS_PER_AD = 5;
  const COINS_PER_AD = 10;
  const COINS_PER_EXCHANGE = 10;
  const MESSAGES_PER_EXCHANGE = 5;

  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

  function blankSource() {
    return {
      id: uid(), label: '自定义接口', baseURL: '', model: '', apiKey: '',
      enabled: false, tested: false, ok: false
    };
  }

  function applyAdReward(quota, wallet) {
    return {
      quota: Object.assign({}, quota, { bonus: quota.bonus + BONUS_PER_AD }),
      wallet: Object.assign({}, wallet, { coins: wallet.coins + COINS_PER_AD })
    };
  }

  function exchangeForMessages(quota, wallet) {
    if (wallet.coins < COINS_PER_EXCHANGE) {
      return { ok: false, reason: `G 币不足；需要 ${COINS_PER_EXCHANGE} 币兑换 ${MESSAGES_PER_EXCHANGE} 条消息。` };
    }
    return {
      ok: true,
      quota: Object.assign({}, quota, { bonus: quota.bonus + MESSAGES_PER_EXCHANGE }),
      wallet: Object.assign({}, wallet, { coins: wallet.coins - COINS_PER_EXCHANGE })
    };
  }

  window.DSHGO.rules = {
    FREE_DAILY, BONUS_PER_AD, COINS_PER_AD, COINS_PER_EXCHANGE, MESSAGES_PER_EXCHANGE,
    blankSource, applyAdReward, exchangeForMessages
  };
})();
