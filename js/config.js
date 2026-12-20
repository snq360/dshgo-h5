/* Built-in service configuration.
   The API key lives here as a protected build-time local setting; it is never shown
   or edited in the UI, and it must not be committed to a public repository.
   A static H5 bundle cannot fully hide a key embedded in frontend code: if the key
   must stay secret, serve it through a backend proxy instead. */
(function () {
  'use strict';
  window.DSHGO_CONFIG = {
    service: {
      id: 'agnes',
      label: 'Agnes AI 内置服务',
      baseURL: 'https://apihub.agnes-ai.com/v1',
      /* Leave empty in this delivery. Real key is injected at build time into a
         local protected config; the app falls back to the offline local engine when
         no key or model is available. */
      apiKey: '',
      /* Model id is chosen from the live /models list; nothing is hardcoded here. */
      model: ''
    }
  };
})();
