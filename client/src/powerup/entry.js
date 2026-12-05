import { PowerUpExperience } from './PowerUpExperience.js';

/**
 * Exposes the Three.js Power-Up mount factory on window for boot.js coordination.
 * Bundled natively by Vite in dev and production with zero external network calls.
 */
window.GeeoohPowerUpScene = {
  mount(hostEl, options = {}) {
    let instance = null;
    try {
      instance = new PowerUpExperience(hostEl, {
        onStateChange: options.onStateChange,
        onWarpProgress: options.onWarpProgress,
        onComplete: options.onComplete
      });
      const ok = instance.init({ pulse: Boolean(options.pulse) });
      if (!ok) {
        instance.dispose();
        return null;
      }
      return {
        awaken: () => instance.triggerAwaken(false),
        destroy: () => instance.dispose(),
        getPhase: () => instance.phase
      };
    } catch (err) {
      console.warn('[PowerUp] 3D initialization failed, falling back to 2D:', err);
      if (instance) {
        try {
          instance.dispose();
        } catch (_) {}
      }
      return null;
    }
  }
};

window.dispatchEvent(new CustomEvent('geeooh-powerup-scene-ready'));
