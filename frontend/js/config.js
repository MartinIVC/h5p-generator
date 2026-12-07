/**
 * frontend/js/config.js
 * Módulo de Opciones y Configuración (Tema visual y Gestión de Google Gemini API Key).
 * Gestiona la selección de temas (Claro / Oscuro / Sistema), las credenciales de IA
 * y el modal accesible de configuración general y Just-in-Time.
 */

(function () {
  'use strict';

  // =========================================================================
  // CONSTANTES Y ESTADO
  // =========================================================================

  const THEMES = {
    LIGHT: 'light',
    DARK: 'dark',
    SYSTEM: 'system'
  };

  const THEME_STORAGE_KEY = 'h5p_theme_preference';

  const state = {
    currentTheme: localStorage.getItem(THEME_STORAGE_KEY) || THEMES.SYSTEM,
    hasKey: false,
    maskedKey: '',
    storageError: false,
    moodleConfigured: false,
    moodleBaseUrl: '',
    moodleMaskedToken: '',
    moodleSiteName: '',
    moodleSupportsDirectPublish: false,
    moodleStorageError: false,
    notificationsEnabled: true,
    notificationsSupported: true,
    isEditingKey: false,
    isConfirmingRemoveKey: false,
    isEditingMoodle: false,
    isConfirmingRemoveMoodle: false,
    verifiedMoodleSiteName: '',
    verifiedMoodleSupportsDirectPublish: null,
    onSuccessCallback: null,
    onMoodleSuccessCallback: null,
    listeners: []
  };
  let backupBusy = false;

  // =========================================================================
  // GESTIÓN DE TEMAS (CLARO / OSCURO / SISTEMA)
  // =========================================================================

  /**
   * Resuelve si el sistema operativo tiene activado el modo oscuro
   * @returns {boolean}
   */
  function isSystemDark() {
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  }

  /**
   * Aplica la clase correspondiente ('dark' o 'light') en el elemento <html>
   * @param {string} theme ('light' | 'dark' | 'system')
   */
  function applyTheme(theme) {
    const root = document.documentElement;
    let effectiveDark = false;

    if (theme === THEMES.DARK) {
      effectiveDark = true;
    } else if (theme === THEMES.LIGHT) {
      effectiveDark = false;
    } else {
      // Modo Sistema
      effectiveDark = isSystemDark();
    }

    if (effectiveDark) {
      root.classList.add('dark');
      root.classList.remove('light');
    } else {
      root.classList.add('light');
      root.classList.remove('dark');
    }

    state.currentTheme = theme;
  }

  /**
   * Guarda y aplica la preferencia de tema seleccionada
   * @param {string} theme ('light' | 'dark' | 'system')
   */
  function setTheme(theme) {
    if (!Object.values(THEMES).includes(theme)) return;
    localStorage.setItem(THEME_STORAGE_KEY, theme);
    applyTheme(theme);
    updateThemeUI();
  }

  /**
   * Actualiza los estados visuales (radio y tarjeta activa) dentro del modal
   */
  function updateThemeUI() {
    const modal = document.getElementById('modal-settings');
    if (!modal || modal.classList.contains('hidden')) return;

    const cards = modal.querySelectorAll('.theme-option-card');
    cards.forEach(card => {
      const value = card.getAttribute('data-theme');
      const isSelected = value === state.currentTheme;
      card.classList.toggle('active', isSelected);

      const radio = card.querySelector('input[type="radio"]');
      if (radio) radio.checked = isSelected;
    });
  }

  // =========================================================================
  // GESTIÓN DE API KEY DE GEMINI
  // =========================================================================

  /**
   * Helper para invocar la API segura de Electron.
   */
  const api = {
    async getApiKeyStatus() {
      if (window.academicAPI && typeof window.academicAPI.getApiKeyStatus === 'function') {
        return window.academicAPI.getApiKeyStatus();
      }
      return { hasKey: false, maskedKey: '' };
    },
    async saveApiKey(key) {
      if (window.academicAPI && typeof window.academicAPI.saveApiKey === 'function') {
        return window.academicAPI.saveApiKey(key);
      }
      throw new Error('El almacenamiento seguro solo está disponible en la aplicación de escritorio.');
    },
    async removeApiKey() {
      if (window.academicAPI && typeof window.academicAPI.removeApiKey === 'function') {
        return window.academicAPI.removeApiKey();
      }
      localStorage.removeItem('h5p_gemini_api_key');
      return { hasKey: false, maskedKey: '' };
    },
    async getNotificationSettings() {
      if (window.academicAPI && typeof window.academicAPI.getNotificationSettings === 'function') {
        return window.academicAPI.getNotificationSettings();
      }
      return { enabled: true, supported: false };
    },
    async setNotificationSettings(enabled) {
      if (window.academicAPI && typeof window.academicAPI.setNotificationSettings === 'function') {
        return window.academicAPI.setNotificationSettings({ enabled: Boolean(enabled) });
      }
      return { enabled: Boolean(enabled), supported: false };
    },
    async getMoodleConfigStatus() {
      if (window.academicAPI && typeof window.academicAPI.getMoodleConfigStatus === 'function') {
        return window.academicAPI.getMoodleConfigStatus();
      }
      return { status: 'ok', configured: false, baseUrl: '', maskedToken: '', siteName: '' };
    },
    async saveMoodleConfig(payload) {
      if (window.academicAPI && typeof window.academicAPI.saveMoodleConfig === 'function') {
        return window.academicAPI.saveMoodleConfig(payload);
      }
      return { status: 'error', code: 'NOT_AVAILABLE', message: 'Esta función solo está disponible en la aplicación de escritorio.' };
    },
    async verifyMoodleConnection(candidate) {
      if (window.academicAPI && typeof window.academicAPI.verifyMoodleConnection === 'function') {
        return window.academicAPI.verifyMoodleConnection(candidate);
      }
      return { status: 'error', code: 'NOT_AVAILABLE', message: 'Esta función solo está disponible en la aplicación de escritorio.' };
    },
    async removeMoodleConfig() {
      if (window.academicAPI && typeof window.academicAPI.removeMoodleConfig === 'function') {
        return window.academicAPI.removeMoodleConfig();
      }
      return { status: 'ok', configured: false, baseUrl: '', maskedToken: '', siteName: '' };
    }
  };

  /**
   * Notifica a los suscriptores cuando cambia el estado de la clave
   */
  function notifyListeners() {
    state.listeners.forEach(fn => {
      try {
        fn({ hasKey: state.hasKey, maskedKey: state.maskedKey });
      } catch (err) {
        console.error('[config.js] Error en listener:', err);
      }
    });
  }

  /**
   * Consulta el estado actual de la clave
   */
  async function refreshStatus() {
    try {
      const status = await api.getApiKeyStatus();
      state.hasKey = Boolean(status.hasKey);
      state.maskedKey = status.maskedKey || '';
      state.storageError = false;
      notifyListeners();
    } catch {
      console.error('[config.js] No se pudo consultar el estado de la clave.');
      state.hasKey = false;
      state.maskedKey = '';
      state.storageError = true;
      notifyListeners();
    }
  }

  async function refreshNotificationSettings() {
    try {
      const settings = await api.getNotificationSettings();
      state.notificationsEnabled = settings?.enabled !== false;
      state.notificationsSupported = Boolean(settings?.supported);
    } catch {
      state.notificationsEnabled = true;
      state.notificationsSupported = false;
    }
  }

  async function refreshMoodleStatus() {
    try {
      const res = await api.getMoodleConfigStatus();
      if (res?.status === 'ok') {
        state.moodleConfigured = Boolean(res.configured);
        state.moodleBaseUrl = res.baseUrl || '';
        state.moodleMaskedToken = res.maskedToken || '';
        state.moodleSiteName = res.siteName || '';
        state.moodleSupportsDirectPublish = Boolean(res.supportsDirectPublish);
        state.moodleStorageError = false;
      } else {
        state.moodleConfigured = false;
        state.moodleBaseUrl = '';
        state.moodleMaskedToken = '';
        state.moodleSiteName = '';
        state.moodleSupportsDirectPublish = false;
        state.moodleStorageError = res?.code === 'SECURE_STORAGE_UNAVAILABLE';
      }
    } catch {
      state.moodleConfigured = false;
      state.moodleBaseUrl = '';
      state.moodleMaskedToken = '';
      state.moodleSiteName = '';
      state.moodleSupportsDirectPublish = false;
      state.moodleStorageError = true;
    }
  }

  /**
   * Abre el modal de configuración general (Opciones)
   */
  async function openSettingsModal() {
    await Promise.all([refreshStatus(), refreshMoodleStatus(), refreshNotificationSettings()]);
    state.isEditingKey = !state.hasKey;
    state.isEditingMoodle = !state.moodleConfigured;
    state.verifiedMoodleSiteName = state.moodleSiteName || '';
    state.verifiedMoodleSupportsDirectPublish = null;
    renderSettingsModal('general');
  }

  /**
   * Abre el modal Just-in-Time cuando una acción requiere obligatoriamente la clave
   * @param {Function} [onSuccess] Callback que se ejecuta tras ingresar la clave exitosamente
   */
  async function requireApiKey(onSuccess = null, isCurrent = () => true) {
    await refreshStatus();
    if (!isCurrent()) return;
    if (state.hasKey) {
      if (typeof onSuccess === 'function') onSuccess();
      return;
    }
    state.onSuccessCallback = onSuccess;
    state.isEditingKey = true;
    renderSettingsModal('gemini');
  }

  /**
   * Abre el modal Just-in-Time enfocado en la conexión con Moodle (Archivos privados)
   * @param {Function} [onSuccess] Callback al guardar la conexión
   */
  async function openMoodleConfig(onSuccess = null, isCurrent = () => true) {
    await refreshMoodleStatus();
    if (!isCurrent()) return;
    state.onMoodleSuccessCallback = typeof onSuccess === 'function' ? onSuccess : null;
    state.isEditingMoodle = true;
    state.isConfirmingRemoveMoodle = false;
    state.verifiedMoodleSiteName = state.moodleSiteName || '';
    renderSettingsModal('moodle');
  }

  // =========================================================================
  // RENDERIZADO DEL MODAL
  // =========================================================================

  /**
   * Genera el HTML de la sección de apariencia (selector de tema)
   */
  function getThemeSectionHTML() {
    return `
      <section class="settings-section">
        <div class="settings-section-header">
          <h4 class="settings-section-title">Apariencia</h4>
          <p class="settings-section-desc">
            Elige el tema visual para la interfaz del generador.
          </p>
        </div>

        <fieldset class="theme-selector-fieldset">
          <legend class="sr-only">Selección de tema visual</legend>
        <div class="theme-selector-grid">
          <!-- Opción Claro -->
          <label
            class="theme-option-card ${state.currentTheme === THEMES.LIGHT ? 'active' : ''}"
            data-theme="${THEMES.LIGHT}"
          >
            <input
              type="radio"
              name="theme-choice"
              value="${THEMES.LIGHT}"
              class="hidden-radio"
              ${state.currentTheme === THEMES.LIGHT ? 'checked' : ''}
            />
            <div class="theme-icon-circle theme-icon-light">
              <svg class="icon-svg" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2">
                <circle cx="12" cy="12" r="5"></circle>
                <line x1="12" y1="1" x2="12" y2="3"></line>
                <line x1="12" y1="21" x2="12" y2="23"></line>
                <line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line>
                <line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line>
                <line x1="1" y1="12" x2="3" y2="12"></line>
                <line x1="21" y1="12" x2="23" y2="12"></line>
                <line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line>
                <line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line>
              </svg>
            </div>
            <div class="theme-card-info">
              <strong class="theme-card-title">Tema Claro</strong>
              <span class="theme-card-desc">Diseño estándar luminoso</span>
            </div>
          </label>

          <!-- Opción Oscuro -->
          <label
            class="theme-option-card ${state.currentTheme === THEMES.DARK ? 'active' : ''}"
            data-theme="${THEMES.DARK}"
          >
            <input
              type="radio"
              name="theme-choice"
              value="${THEMES.DARK}"
              class="hidden-radio"
              ${state.currentTheme === THEMES.DARK ? 'checked' : ''}
            />
            <div class="theme-icon-circle theme-icon-dark">
              <svg class="icon-svg" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>
              </svg>
            </div>
            <div class="theme-card-info">
              <strong class="theme-card-title">Tema Oscuro</strong>
              <span class="theme-card-desc">Reduce el cansancio visual</span>
            </div>
          </label>

          <!-- Opción Sistema -->
          <label
            class="theme-option-card ${state.currentTheme === THEMES.SYSTEM ? 'active' : ''}"
            data-theme="${THEMES.SYSTEM}"
          >
            <input
              type="radio"
              name="theme-choice"
              value="${THEMES.SYSTEM}"
              class="hidden-radio"
              ${state.currentTheme === THEMES.SYSTEM ? 'checked' : ''}
            />
            <div class="theme-icon-circle theme-icon-system">
              <svg class="icon-svg" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2">
                <rect x="2" y="3" width="20" height="14" rx="2" ry="2"></rect>
                <line x1="8" y1="21" x2="16" y2="21"></line>
                <line x1="12" y1="17" x2="12" y2="21"></line>
              </svg>
            </div>
            <div class="theme-card-info">
              <strong class="theme-card-title">Sistema</strong>
              <span class="theme-card-desc">Sincroniza con tu equipo</span>
            </div>
          </label>
        </div>
        </fieldset>
        <fieldset class="motion-preference-fieldset">
          <legend class="form-label">Movimiento de la interfaz</legend>
          <p class="settings-section-desc">Las transiciones respetan la preferencia de movimiento del sistema.</p>
          <div class="motion-preference-options">
            <label><input type="radio" name="motion-preference" value="system" ${window.uiPreferences?.getMotionPreference() !== 'reduced' ? 'checked' : ''}> Seguir al sistema</label>
            <label><input type="radio" name="motion-preference" value="reduced" ${window.uiPreferences?.getMotionPreference() === 'reduced' ? 'checked' : ''}> Reducir efectos</label>
          </div>
        </fieldset>
        <fieldset class="motion-preference-fieldset notifications-preference-fieldset">
          <legend class="form-label">Notificaciones del sistema</legend>
          <p class="settings-section-desc" id="notifications-preference-desc">
            ${state.notificationsSupported
              ? 'Avisa desde el sistema operativo al terminar tareas en segundo plano. Los avisos visibles dentro de la aplicación siempre permanecen activos.'
              : 'Las notificaciones del sistema no están disponibles en este equipo. Los avisos visibles dentro de la aplicación siguen activos.'}
          </p>
          <div class="motion-preference-options">
            <label><input type="radio" name="system-notifications" value="enabled" ${state.notificationsEnabled ? 'checked' : ''} ${!state.notificationsSupported ? 'disabled' : ''}> Activadas en segundo plano</label>
            <label><input type="radio" name="system-notifications" value="disabled" ${!state.notificationsEnabled ? 'checked' : ''} ${!state.notificationsSupported ? 'disabled' : ''}> Desactivadas</label>
          </div>
          <p class="notifications-preference-status" id="notifications-preference-status" role="status" aria-live="polite" aria-atomic="true"></p>
        </fieldset>
      </section>
    `;
  }

  function escapeHtml(value) {
    if (window.uiEscapeHtml) return window.uiEscapeHtml(value);
    return String(value ?? '').replace(/[&<>"']/g, ch => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[ch]);
  }

  /**
   * Genera el HTML de la sección de Google Gemini API Key
   */
  function getApiKeySectionHTML(isJustInTime) {
    let keyContentHTML = '';

    if (state.isConfirmingRemoveKey) {
      keyContentHTML = `
        <div class="api-key-remove-confirmation" role="group" aria-label="Confirmar eliminación de la clave">
          <p>¿Deseas eliminar la clave de Gemini? Tendrás que ingresarla nuevamente antes de generar actividades.</p>
          <div class="api-key-card-actions">
            <button type="button" class="btn-secondary" id="btn-cancel-remove-api-key">Cancelar</button>
            <button type="button" class="btn-text-danger" id="btn-confirm-remove-api-key">Eliminar clave</button>
          </div>
        </div>
      `;
    } else if (state.hasKey && !state.isEditingKey) {
      keyContentHTML = `
        <div class="api-key-configured-card">
          <div class="api-key-status-row">
            <div class="api-key-badge-success">
              <svg class="icon-svg" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path>
                <polyline points="22 4 12 14.01 9 11.01"></polyline>
              </svg>
              <span>Clave guardada</span>
            </div>
            <code class="api-key-masked">${escapeHtml(state.maskedKey)}</code>
          </div>
          <div class="api-key-card-actions">
            <button type="button" class="btn-secondary" id="btn-verify-api-key">Probar clave</button>
            <button type="button" class="btn-secondary" id="btn-change-api-key">
              Cambiar Clave
            </button>
            <button type="button" class="btn-text-danger" id="btn-remove-api-key">
              Eliminar
            </button>
          </div>
        </div>
      `;
    } else {
      keyContentHTML = `
        <form id="form-api-key" class="api-key-form">
          <div class="form-group">
            <label for="input-gemini-key" class="form-label">
              API Key de Google Gemini <span class="required-indicator">*</span>
            </label>
            <div class="api-key-input-wrap">
              <input
                type="password"
                id="input-gemini-key"
                class="form-control"
                placeholder="AIzaSy..."
                autocomplete="off"
                spellcheck="false"
                required
              />
              <button
                type="button"
                class="btn-icon btn-toggle-pwd"
                id="btn-toggle-key-visibility"
                title="Mostrar/Ocultar clave"
                aria-label="Mostrar u ocultar clave"
              >
                <svg class="icon-svg" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8z"></path>
                  <circle cx="12" cy="12" r="3"></circle>
                </svg>
              </button>
            </div>
            <p class="api-key-help-text">
              ¿No tienes una clave? Puedes obtenerla de forma gratuita en
              <a href="#" class="link-external" id="link-get-gemini-key" target="_blank" rel="noopener noreferrer">
                Google AI Studio &nearr;
              </a>
            </p>
          </div>
          <div class="api-key-actions-row">
            <button type="button" class="btn-secondary" id="btn-verify-api-key">Probar clave</button>
            ${state.hasKey ? `
              <button type="button" class="btn-secondary" id="btn-cancel-edit-key">
                Cancelar
              </button>
            ` : ''}
            <button type="submit" class="btn-primary" id="btn-save-api-key">
              ${state.hasKey ? 'Actualizar Clave' : 'Guardar Clave'}
            </button>
          </div>
        </form>
      `;
    }

    return `
      <section class="settings-section">
        <div class="settings-section-header">
          <h4 class="settings-section-title">Generación con Google Gemini</h4>
          <p class="settings-section-desc">
            ${isJustInTime
              ? 'Se requiere una clave API para generar actividades H5P interactivas con IA a partir de tus documentos docentes.'
              : 'La clave API se utiliza localmente en tu equipo para analizar tus apuntes docentes y generar preguntas y actividades interactivas H5P con IA.'}
          </p>
        </div>
        ${state.storageError ? `
          <p class="api-key-verification-error" role="alert">
            No se pudo acceder al almacenamiento seguro de claves en este equipo. Comprueba que el llavero del sistema esté desbloqueado e inténtalo de nuevo.
          </p>
        ` : ''}
        ${keyContentHTML}
        <p id="api-key-verification" role="status" aria-live="polite"></p>
      </section>
    `;
  }

  function getDataBackupSectionHTML() {
    return `
      <section class="settings-section backup-settings-section">
        <div class="settings-section-header">
          <h4 class="settings-section-title">Datos y copias de seguridad</h4>
          <p class="settings-section-desc">La copia guarda los metadatos de ramos, proyectos, borradores y Papelera. El contenido editable y las instrucciones de generación permanecen en el equipo. La copia omite la clave de Gemini, el token de Moodle, los documentos fuente, los archivos .h5p y sus ubicaciones.</p>
        </div>
        <div class="backup-actions-row">
          <button type="button" class="btn-secondary" id="btn-export-backup">Crear copia</button>
          <button type="button" class="btn-secondary" id="btn-preview-backup">Restaurar copia</button>
        </div>
        <div class="backup-preview hidden" id="backup-preview" aria-live="polite">
          <strong>Contenido de la copia</strong>
          <p id="backup-preview-summary"></p>
          <p class="backup-privacy-note">La clave actual de Gemini y la conexión con Moodle se conservarán. Los proyectos restaurados no tendrán una ubicación de archivo; sus archivos .h5p originales no se copian.</p>
          <div class="backup-restore-options" id="backup-restore-options">
            <button type="button" class="btn-secondary" id="btn-merge-backup">Combinar con mis datos</button>
            <button type="button" class="btn-text-danger" id="btn-prepare-replace-backup">Reemplazar mis datos</button>
          </div>
          <div class="backup-replace-confirm hidden" id="backup-replace-confirm" role="group" aria-label="Confirmar reemplazo de datos">
            <p>Se reemplazarán tus ramos, proyectos, borradores y elementos de la Papelera. El sistema guardará una copia local de los metadatos antes del cambio. Los registros restaurados quedarán desvinculados de cualquier editable local.</p>
            <div class="backup-actions-row">
              <button type="button" class="btn-secondary" id="btn-cancel-replace-backup">Cancelar</button>
              <button type="button" class="btn-text-danger" id="btn-confirm-replace-backup">Confirmar reemplazo</button>
            </div>
          </div>
        </div>
        <p class="backup-operation-status" id="backup-operation-status" role="status" aria-live="polite"></p>
      </section>
    `;
  }

  /**
   * Genera el HTML de la sección de conexión con Moodle (Archivos privados)
   */
  function getMoodleSectionHTML(isJustInTime = false) {
    let moodleContentHTML = '';

    if (state.isConfirmingRemoveMoodle) {
      moodleContentHTML = `
        <div class="api-key-remove-confirmation" role="group" aria-label="Confirmar eliminación de la conexión con Moodle">
          <p>¿Deseas eliminar la conexión con Moodle? Podrás volver a configurarla cuando necesites enviar actividades.</p>
          <div class="api-key-card-actions">
            <button type="button" class="btn-secondary" id="btn-cancel-remove-moodle">Cancelar</button>
            <button type="button" class="btn-text-danger" id="btn-confirm-remove-moodle">Eliminar conexión</button>
          </div>
        </div>
      `;
    } else if (state.moodleConfigured && !state.isEditingMoodle) {
      const badgeLabel = state.moodleSiteName
        ? `Conectado a ${state.moodleSiteName}`
        : 'Conexión con Moodle guardada';
      const capabilityNote = state.moodleSupportsDirectPublish
        ? 'Publicación directa en cursos y unidades disponible (+ Archivos privados).'
        : 'Modo estándar: envío a Archivos privados de Moodle.';
      moodleContentHTML = `
        <div class="api-key-configured-card">
          <div class="api-key-status-row">
            <div class="api-key-badge-success">
              <svg class="icon-svg" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path>
                <polyline points="22 4 12 14.01 9 11.01"></polyline>
              </svg>
              <span>${escapeHtml(badgeLabel)}</span>
            </div>
            <code class="api-key-masked">${escapeHtml(state.moodleMaskedToken)}</code>
          </div>
          <p class="moodle-url-display">${escapeHtml(state.moodleBaseUrl)}</p>
          <p class="moodle-capability-note">${escapeHtml(capabilityNote)}</p>
          <div class="api-key-card-actions">
            <button type="button" class="btn-secondary" id="btn-verify-moodle">Probar conexión</button>
            <button type="button" class="btn-secondary" id="btn-change-moodle">Cambiar</button>
            <button type="button" class="btn-text-danger" id="btn-remove-moodle">Eliminar</button>
          </div>
        </div>
      `;
    } else {
      moodleContentHTML = `
        <form id="form-moodle-config" class="api-key-form">
          <div class="form-group">
            <label for="input-moodle-url" class="form-label">
              Dirección de Moodle (URL) <span class="required-indicator">*</span>
            </label>
            <input
              type="url"
              id="input-moodle-url"
              class="form-control"
              placeholder="https://lms.ucm.cl"
              value="${escapeHtml(state.moodleBaseUrl)}"
              autocomplete="off"
              spellcheck="false"
              required
            />
          </div>
          <div class="form-group">
            <label for="input-moodle-token" class="form-label">
              Token personal de Moodle ${state.moodleConfigured ? '(déjalo vacío para conservar el actual)' : '<span class="required-indicator">*</span>'}
            </label>
            <div class="api-key-input-wrap">
              <input
                type="password"
                id="input-moodle-token"
                class="form-control"
                placeholder="${state.moodleConfigured ? '•••••••••••• (conserva el token actual)' : 'Token de Moodle mobile web service'}"
                autocomplete="off"
                spellcheck="false"
                ${state.moodleConfigured ? '' : 'required'}
              />
              <button
                type="button"
                class="btn-icon btn-toggle-pwd"
                id="btn-toggle-moodle-token-visibility"
                title="Mostrar u ocultar token"
                aria-label="Mostrar u ocultar token de Moodle"
              >
                <svg class="icon-svg" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                  <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8z"></path>
                  <circle cx="12" cy="12" r="3"></circle>
                </svg>
              </button>
            </div>
            <details class="moodle-guide-box">
              <summary>¿Cómo obtener tu token? (Preferencias → Claves de seguridad)</summary>
              <ol>
                <li>Abre tu perfil en Moodle y entra en <em>Preferencias → Claves de seguridad</em>.</li>
                <li>Copia la clave del servicio <em>Moodle mobile web service</em>.</li>
                <li>Las actividades se envían a la raíz de tus <strong>Archivos privados</strong> (sin instalar plugins en el LMS).</li>
              </ol>
            </details>
          </div>
          <div class="api-key-actions-row">
            <button type="button" class="btn-secondary" id="btn-verify-moodle">Probar conexión</button>
            ${state.moodleConfigured ? '<button type="button" class="btn-secondary" id="btn-cancel-edit-moodle">Cancelar</button>' : ''}
            <button type="submit" class="btn-primary" id="btn-save-moodle">
              ${state.moodleConfigured ? 'Actualizar conexión' : 'Guardar conexión'}
            </button>
          </div>
        </form>
      `;
    }

    return `
      <section class="settings-section" id="settings-section-moodle">
        <div class="settings-section-header">
          <h4 class="settings-section-title">${isJustInTime ? 'Conecta tu cuenta de Moodle' : 'Conexión con Moodle (LMS)'}</h4>
          <p class="settings-section-desc">
            ${isJustInTime
              ? 'Configura la dirección y el token personal de tu Moodle para enviar archivos .h5p directamente a tus Archivos privados.'
              : 'Envía los paquetes .h5p generados directamente a tus Archivos privados de Moodle. El token se guarda cifrado localmente y nunca se incluye en copias de seguridad.'}
          </p>
        </div>
        ${state.moodleStorageError ? `
          <div class="api-key-security-warning" role="alert">
            No se pudo acceder al almacenamiento seguro del sistema. Revisa el llavero del equipo para guardar el token de Moodle.
          </div>
        ` : ''}
        ${moodleContentHTML}
        <p id="moodle-verification-status" class="api-key-verification" role="status" aria-live="polite" aria-atomic="true"></p>
      </section>
    `;
  }

  /**
   * Renderiza el contenido del modal de opciones / clave API / Moodle
   * @param {'general'|'gemini'|'moodle'|boolean} mode
   */
  function renderSettingsModal(mode = 'general') {
    const modal = document.getElementById('modal-settings');
    if (!modal) return;

    const resolvedMode = mode === true ? 'gemini' : (mode === false ? 'general' : mode);
    const isJustInTime = resolvedMode === 'gemini' || resolvedMode === 'moodle';

    const headerTitle = resolvedMode === 'gemini'
      ? 'Clave de Inteligencia Artificial Requerida'
      : resolvedMode === 'moodle'
        ? 'Conexión con Moodle (Archivos privados)'
        : 'Opciones y Configuración';

    let bodyContent = '';
    if (resolvedMode === 'gemini') {
      bodyContent = getApiKeySectionHTML(true);
    } else if (resolvedMode === 'moodle') {
      bodyContent = getMoodleSectionHTML(true);
    } else {
      bodyContent = `
        ${getThemeSectionHTML()}
        <hr class="settings-divider" />
        ${getApiKeySectionHTML(false)}
        <hr class="settings-divider" />
        ${getMoodleSectionHTML(false)}
        <hr class="settings-divider" />
        ${getDataBackupSectionHTML()}
      `;
    }

    modal.innerHTML = `
      <div class="modal-dialog-content settings-dialog-box">
        <header class="modal-dialog-header">
          <div class="modal-dialog-title-wrap">
            <svg class="icon-svg modal-header-icon" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2">
              <circle cx="12" cy="12" r="3"></circle>
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
            </svg>
            <h3 class="modal-dialog-title" id="modal-settings-title">${headerTitle}</h3>
          </div>
          <button type="button" class="btn-icon btn-close-dialog" id="btn-close-settings-modal" aria-label="Cerrar ventana">
            <svg class="icon-svg" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </header>

        <div class="settings-dialog-body">
          ${bodyContent}
        </div>

        <footer class="modal-dialog-footer">
          <button type="button" class="${isJustInTime ? 'btn-secondary' : 'btn-primary'}" id="btn-close-settings-modal-footer">
            ${isJustInTime ? 'Cerrar' : 'Listo'}
          </button>
        </footer>
      </div>
    `;

    let pendingBackupId = null;
    const resetModalState = () => {
      state.isEditingKey = false;
      state.isConfirmingRemoveKey = false;
      state.isEditingMoodle = false;
      state.isConfirmingRemoveMoodle = false;
      state.onSuccessCallback = null;
      state.onMoodleSuccessCallback = null;
      pendingBackupId = null;
    };

    const closeModal = () => {
      if (window.uiDialog) window.uiDialog.close(modal);
      else {
        modal.classList.add('hidden');
        resetModalState();
      }
    };

    const initialFocus = resolvedMode === 'moodle'
      ? (state.isConfirmingRemoveMoodle ? '#btn-cancel-remove-moodle' : '#input-moodle-url')
      : (state.isConfirmingRemoveKey ? '#btn-cancel-remove-api-key' : '#input-gemini-key');

    window.uiDialog?.open(modal, {
      focus: initialFocus,
      onEscape: closeModal,
      onClose: resetModalState
    });

    const btnClose = document.getElementById('btn-close-settings-modal');
    if (btnClose) btnClose.addEventListener('click', closeModal);

    const btnFooterClose = document.getElementById('btn-close-settings-modal-footer');
    if (btnFooterClose) btnFooterClose.addEventListener('click', closeModal);

    const setLiveStatus = (element, message, isError = false) => {
      if (!element) return;
      element.setAttribute('role', isError ? 'alert' : 'status');
      element.setAttribute('aria-live', isError ? 'assertive' : 'polite');
      element.setAttribute('aria-atomic', 'true');
      element.textContent = message;
    };

    const backupStatus = document.getElementById('backup-operation-status');
    const isBackupViewOpen = () => backupStatus?.isConnected && !modal.classList.contains('hidden');
    const reportBackup = (message, type = 'info') => {
      if (isBackupViewOpen()) setLiveStatus(backupStatus, message, type === 'error');
      else window.uiMessage?.(message, type);
    };
    const backupPreview = document.getElementById('backup-preview');
    const backupPreviewSummary = document.getElementById('backup-preview-summary');
    const replaceConfirm = document.getElementById('backup-replace-confirm');
    const formatBackupCounts = counts => `${counts.courses} ramos, ${counts.projects} proyectos, ${counts.drafts || 0} borradores y ${counts.trash || 0} elementos en la Papelera.`;

    document.getElementById('btn-export-backup')?.addEventListener('click', async (event) => {
      if (backupBusy) return;
      backupBusy = true;
      const button = event.currentTarget;
      button.disabled = true;
      button.textContent = 'Creando copia…';
      setLiveStatus(backupStatus, 'Creando copia de seguridad…');
      try {
        const result = await window.academicAPI?.exportBackup?.();
        if (!result) throw new Error('La función de copias de seguridad no está disponible.');
        if (result.canceled) {
          setLiveStatus(backupStatus, 'Creación de copia cancelada.');
          return;
        }
        reportBackup(`Copia creada con ${formatBackupCounts(result.summary.counts)}`, 'success');
      } catch (err) {
        reportBackup('No se pudo crear la copia de seguridad. Inténtalo de nuevo.', 'error');
      } finally {
        backupBusy = false;
        button.disabled = false;
        button.textContent = 'Crear copia';
      }
    });

    document.getElementById('btn-preview-backup')?.addEventListener('click', async (event) => {
      if (backupBusy) return;
      backupBusy = true;
      const button = event.currentTarget;
      button.disabled = true;
      button.textContent = 'Revisando…';
      setLiveStatus(backupStatus, 'Revisando copia de seguridad…');
      backupPreview.classList.add('hidden');
      pendingBackupId = null;
      try {
        const result = await window.academicAPI?.previewBackup?.();
        if (!isBackupViewOpen()) return;
        if (!result) throw new Error('La función de restauración no está disponible.');
        if (result.canceled) {
          setLiveStatus(backupStatus, 'Selección de copia cancelada.');
          return;
        }
        setLiveStatus(backupStatus, 'Copia lista para restaurar.');
        pendingBackupId = result.backupId;
        const exportedDate = result.exportedAt ? new Date(result.exportedAt) : null;
        const formattedExportDate = exportedDate && !Number.isNaN(exportedDate.getTime())
          ? exportedDate.toLocaleString('es-CL')
          : 'no indicada';
        backupPreviewSummary.textContent = `${formatBackupCounts(result.counts)} Fecha de la copia: ${formattedExportDate}.`;
        backupPreview.classList.remove('hidden');
        replaceConfirm.classList.add('hidden');
        document.getElementById('btn-merge-backup')?.focus();
      } catch (err) {
        setLiveStatus(backupStatus, 'No se pudo leer la copia de seguridad. Comprueba el archivo e inténtalo de nuevo.', true);
      } finally {
        backupBusy = false;
        button.disabled = false;
        button.textContent = 'Restaurar copia';
      }
    });

    async function restoreSelectedBackup(strategy, button) {
      if (!pendingBackupId || backupBusy) return;
      backupBusy = true;
      button.disabled = true;
      const previousText = button.textContent;
      button.textContent = 'Restaurando…';
      setLiveStatus(backupStatus, 'Restaurando copia de seguridad…');
      try {
        await window.academicAPI.restoreBackup(pendingBackupId, strategy);
        pendingBackupId = null;
        backupPreview.classList.add('hidden');
        if (isBackupViewOpen()) closeModal();
        window.uiMessage?.('Copia restaurada. Se actualizará la biblioteca.', 'success');
        Promise.resolve(window.coursesManager?.navigateToHome?.()).catch(() => {
          window.uiMessage?.('Copia restaurada. No se pudo actualizar la biblioteca.', 'warning');
        });
      } catch {
        reportBackup('No se pudo restaurar la copia de seguridad. Inténtalo de nuevo.', 'error');
      } finally {
        backupBusy = false;
        button.disabled = false;
        button.textContent = previousText;
      }
    }

    document.getElementById('btn-merge-backup')?.addEventListener('click', event => {
      restoreSelectedBackup('merge', event.currentTarget);
    });
    document.getElementById('btn-prepare-replace-backup')?.addEventListener('click', () => {
      replaceConfirm.classList.remove('hidden');
      document.getElementById('btn-confirm-replace-backup')?.focus();
    });
    document.getElementById('btn-cancel-replace-backup')?.addEventListener('click', () => {
      replaceConfirm.classList.add('hidden');
      document.getElementById('btn-prepare-replace-backup')?.focus();
    });
    document.getElementById('btn-confirm-replace-backup')?.addEventListener('click', event => {
      restoreSelectedBackup('replace', event.currentTarget);
    });

    // Eventos de selección de tema (si está presente)
    const themeCards = modal.querySelectorAll('.theme-option-card');
    themeCards.forEach(card => {
      const radio = card.querySelector('input[name="theme-choice"]');
      if (radio) radio.addEventListener('change', () => setTheme(radio.value));
    });

    modal.querySelectorAll('input[name="motion-preference"]').forEach(radio => {
      radio.addEventListener('change', () => window.uiPreferences?.setMotionPreference(radio.value));
    });

    const notificationRadios = Array.from(modal.querySelectorAll('input[name="system-notifications"]'));
    const notificationStatus = document.getElementById('notifications-preference-status');
    notificationRadios.forEach(radio => {
      radio.addEventListener('change', async () => {
        if (!radio.checked) return;
        const previous = state.notificationsEnabled;
        const nextEnabled = radio.value === 'enabled';
        notificationRadios.forEach(item => { item.disabled = true; });
        try {
          const updated = await api.setNotificationSettings(nextEnabled);
          state.notificationsEnabled = updated?.enabled !== false;
          state.notificationsSupported = Boolean(updated?.supported);
          setLiveStatus(
            notificationStatus,
            state.notificationsEnabled
              ? 'Notificaciones del sistema activadas para tareas en segundo plano.'
              : 'Notificaciones del sistema desactivadas. Los avisos visibles en la aplicación siguen activos.'
          );
        } catch {
          state.notificationsEnabled = previous;
          notificationRadios.forEach(item => {
            item.checked = item.value === (previous ? 'enabled' : 'disabled');
          });
          setLiveStatus(notificationStatus, 'No se pudo guardar la preferencia de notificaciones.', true);
        } finally {
          notificationRadios.forEach(item => { item.disabled = !state.notificationsSupported; });
        }
      });
    });

    // Botón cambiar clave
    const btnChange = document.getElementById('btn-change-api-key');
    if (btnChange) {
      btnChange.addEventListener('click', () => {
        state.isEditingKey = true;
        renderSettingsModal(resolvedMode);
      });
    }

    // Botón cancelar edición
    const btnCancelEdit = document.getElementById('btn-cancel-edit-key');
    if (btnCancelEdit) {
      btnCancelEdit.addEventListener('click', () => {
        state.isEditingKey = false;
        renderSettingsModal(resolvedMode);
      });
    }

    // Botón eliminar clave
    const btnRemove = document.getElementById('btn-remove-api-key');
    if (btnRemove) {
      btnRemove.addEventListener('click', () => {
        state.isConfirmingRemoveKey = true;
        renderSettingsModal(resolvedMode);
      });
    }

    const btnCancelRemove = document.getElementById('btn-cancel-remove-api-key');
    if (btnCancelRemove) {
      btnCancelRemove.addEventListener('click', () => {
        state.isConfirmingRemoveKey = false;
        renderSettingsModal(resolvedMode);
      });
    }

    const btnConfirmRemove = document.getElementById('btn-confirm-remove-api-key');
    if (btnConfirmRemove) {
      btnConfirmRemove.addEventListener('click', async () => {
        btnConfirmRemove.disabled = true;
        btnConfirmRemove.textContent = 'Eliminando…';
        try {
          await api.removeApiKey();
          await refreshStatus();
          state.isConfirmingRemoveKey = false;
          state.isEditingKey = true;
          renderSettingsModal(resolvedMode);
        } catch (err) {
          btnConfirmRemove.disabled = false;
          btnConfirmRemove.textContent = 'Eliminar clave';
          window.uiMessage?.('No se pudo eliminar la clave. Inténtalo de nuevo.', 'error');
        }
      });
    }

    // Toggle visibilidad de clave
    const btnTogglePwd = document.getElementById('btn-toggle-key-visibility');
    const inputKey = document.getElementById('input-gemini-key');
    const verifyButton = document.getElementById('btn-verify-api-key');
    const verification = document.getElementById('api-key-verification');
    if (verifyButton && verification) {
      verifyButton.addEventListener('click', async () => {
        const candidate = inputKey ? inputKey.value.trim() : null;
        if (inputKey && !candidate) {
          verification.className = 'api-key-verification-error';
          setLiveStatus(verification, 'Ingresa una clave para probarla.', true);
          return;
        }
        verifyButton.disabled = true;
        verification.className = '';
        setLiveStatus(verification, 'Comprobando clave…');
        try {
          const result = await window.academicAPI?.verifyApiKey?.(candidate);
          const messages = {
            valid: 'Clave válida.',
            invalid: 'La clave no es válida.',
            denied: 'Gemini denegó el acceso. Revisa los permisos del proyecto en Google AI Studio.',
            unavailable: 'No hay un modelo de Gemini disponible para comprobar la clave. Inténtalo más tarde.',
            quota: 'Cuota agotada o límite de solicitudes alcanzado.',
            missing: 'No hay una clave guardada.',
            error: 'No se pudo comprobar la clave. Revisa la conexión e inténtalo de nuevo.'
          };
          const isValid = result?.status === 'valid';
          verification.className = isValid ? 'api-key-verification-success' : 'api-key-verification-error';
          setLiveStatus(verification, messages[result?.status] || messages.error, !isValid);
        } catch {
          verification.className = 'api-key-verification-error';
          setLiveStatus(verification, 'No se pudo comprobar la clave. Revisa la conexión e inténtalo de nuevo.', true);
        } finally {
          verifyButton.disabled = false;
        }
      });
      inputKey?.addEventListener('input', () => {
        verification.className = '';
        setLiveStatus(verification, '');
      });
    }
    if (btnTogglePwd && inputKey) {
      btnTogglePwd.addEventListener('click', () => {
        const isPassword = inputKey.type === 'password';
        inputKey.type = isPassword ? 'text' : 'password';
        btnTogglePwd.classList.toggle('active', isPassword);
      });
      setTimeout(() => inputKey.focus(), 100);
    }

    // Link externo a Google AI Studio
    const linkStudio = document.getElementById('link-get-gemini-key');
    if (linkStudio) {
      linkStudio.addEventListener('click', (e) => {
        e.preventDefault();
        const url = 'https://aistudio.google.com/app/apikey';
        if (window.academicAPI && typeof window.academicAPI.openExternalUrl === 'function') {
          window.academicAPI.openExternalUrl(url);
        } else {
          window.open(url, '_blank');
        }
      });
    }

    // Formulario de guardado de clave
    const formKey = document.getElementById('form-api-key');
    if (formKey) {
      formKey.addEventListener('submit', async (e) => {
        e.preventDefault();
        const rawKey = inputKey.value.trim();
        if (!rawKey) {
          window.uiMessage?.('Ingresa una clave API para continuar.', 'error');
          return;
        }

        const saveBtn = document.getElementById('btn-save-api-key');
        const originalLabel = saveBtn ? saveBtn.textContent : '';
        if (saveBtn) {
          saveBtn.disabled = true;
          saveBtn.textContent = 'Guardando…';
        }

        try {
          const res = await api.saveApiKey(rawKey);
          inputKey.value = '';
          state.hasKey = res.hasKey;
          state.maskedKey = res.maskedKey;
          state.storageError = false;
          state.isEditingKey = false;
          notifyListeners();

          const cb = state.onSuccessCallback;
          closeModal();
          window.uiMessage?.('Clave de Gemini guardada.', 'success');

          if (typeof cb === 'function') {
            cb();
          }
        } catch (err) {
          window.uiMessage?.('No se pudo guardar la clave API de forma segura.', 'error');
        } finally {
          if (saveBtn?.isConnected) {
            saveBtn.disabled = false;
            saveBtn.textContent = originalLabel;
          }
        }
      });
    }

    // =========================================================================
    // EVENTOS DE CONEXIÓN CON MOODLE
    // =========================================================================
    const moodleUrlInput = document.getElementById('input-moodle-url');
    const moodleTokenInput = document.getElementById('input-moodle-token');
    const moodleVerifyBtn = document.getElementById('btn-verify-moodle');
    const moodleStatusEl = document.getElementById('moodle-verification-status');
    const moodleToggleBtn = document.getElementById('btn-toggle-moodle-token-visibility');

    document.getElementById('btn-change-moodle')?.addEventListener('click', () => {
      state.isEditingMoodle = true;
      state.isConfirmingRemoveMoodle = false;
      renderSettingsModal(resolvedMode);
    });

    document.getElementById('btn-cancel-edit-moodle')?.addEventListener('click', () => {
      state.isEditingMoodle = false;
      renderSettingsModal(resolvedMode);
    });

    document.getElementById('btn-remove-moodle')?.addEventListener('click', () => {
      state.isConfirmingRemoveMoodle = true;
      renderSettingsModal(resolvedMode);
    });

    document.getElementById('btn-cancel-remove-moodle')?.addEventListener('click', () => {
      state.isConfirmingRemoveMoodle = false;
      renderSettingsModal(resolvedMode);
    });

    document.getElementById('btn-confirm-remove-moodle')?.addEventListener('click', async (event) => {
      const btn = event.currentTarget;
      btn.disabled = true;
      btn.textContent = 'Eliminando…';
      try {
        await api.removeMoodleConfig();
        await refreshMoodleStatus();
        state.isConfirmingRemoveMoodle = false;
        state.isEditingMoodle = true;
        state.verifiedMoodleSiteName = '';
        renderSettingsModal(resolvedMode);
        window.uiMessage?.('Conexión con Moodle eliminada.', 'info');
      } catch {
        btn.disabled = false;
        btn.textContent = 'Eliminar conexión';
        window.uiMessage?.('No se pudo eliminar la conexión con Moodle.', 'error');
      }
    });

    if (moodleToggleBtn && moodleTokenInput) {
      moodleToggleBtn.addEventListener('click', () => {
        const isPwd = moodleTokenInput.type === 'password';
        moodleTokenInput.type = isPwd ? 'text' : 'password';
        moodleToggleBtn.classList.toggle('active', isPwd);
      });
    }

    if (moodleVerifyBtn && moodleStatusEl) {
      moodleVerifyBtn.addEventListener('click', async () => {
        const candidateUrl = moodleUrlInput ? moodleUrlInput.value.trim() : undefined;
        const candidateToken = moodleTokenInput ? moodleTokenInput.value.trim() : undefined;
        if (moodleUrlInput && !candidateUrl) {
          moodleStatusEl.className = 'api-key-verification api-key-verification-error';
          setLiveStatus(moodleStatusEl, 'Ingresa la dirección de tu Moodle para probar la conexión.', true);
          return;
        }
        if (moodleTokenInput && !candidateToken && !state.moodleConfigured) {
          moodleStatusEl.className = 'api-key-verification api-key-verification-error';
          setLiveStatus(moodleStatusEl, 'Ingresa tu token personal de Moodle para probar la conexión.', true);
          return;
        }
        moodleVerifyBtn.disabled = true;
        moodleStatusEl.className = 'api-key-verification';
        setLiveStatus(moodleStatusEl, 'Comprobando conexión con Moodle…');
        try {
          const payload = {};
          if (candidateUrl) payload.baseUrl = candidateUrl;
          if (candidateToken) payload.token = candidateToken;
          const res = await api.verifyMoodleConnection(Object.keys(payload).length > 0 ? payload : null);
          if (res?.status === 'ok') {
            state.verifiedMoodleSiteName = res.siteName || '';
            state.verifiedMoodleSupportsDirectPublish = Boolean(res.supportsDirectPublish);
            const modeText = res.supportsDirectPublish
              ? 'Publicación directa en cursos/unidades y Archivos privados disponibles.'
              : 'Archivos privados disponibles.';
            const label = res.siteName
              ? `Conexión verificada con ${res.siteName}${res.release ? ` (Moodle ${res.release.split(' ')[0]})` : ''}. ${modeText}`
              : `Conexión con Moodle verificada. ${modeText}`;
            moodleStatusEl.className = 'api-key-verification api-key-verification-success';
            setLiveStatus(moodleStatusEl, label, false);
            // Si estamos en tarjeta guardada, persistir el nuevo modo detectado sin exigir reingresar token.
            if (!moodleUrlInput && state.moodleConfigured && state.moodleSupportsDirectPublish !== Boolean(res.supportsDirectPublish)) {
              api.saveMoodleConfig({
                baseUrl: state.moodleBaseUrl,
                siteName: res.siteName || state.moodleSiteName,
                supportsDirectPublish: Boolean(res.supportsDirectPublish)
              }).then(saved => {
                if (saved?.status === 'ok') {
                  state.moodleSiteName = saved.siteName || state.moodleSiteName;
                  state.moodleSupportsDirectPublish = Boolean(saved.supportsDirectPublish);
                }
              }).catch(() => {});
            }
          } else {
            moodleStatusEl.className = 'api-key-verification api-key-verification-error';
            setLiveStatus(moodleStatusEl, res?.message || 'No se pudo comprobar la conexión con Moodle.', true);
          }
        } catch {
          moodleStatusEl.className = 'api-key-verification api-key-verification-error';
          setLiveStatus(moodleStatusEl, 'No se pudo comprobar la conexión con Moodle.', true);
        } finally {
          if (moodleVerifyBtn.isConnected) moodleVerifyBtn.disabled = false;
        }
      });

      const clearMoodleStatus = () => {
        moodleStatusEl.className = 'api-key-verification';
        setLiveStatus(moodleStatusEl, '');
      };
      moodleUrlInput?.addEventListener('input', clearMoodleStatus);
      moodleTokenInput?.addEventListener('input', clearMoodleStatus);
    }

    const formMoodle = document.getElementById('form-moodle-config');
    if (formMoodle) {
      formMoodle.addEventListener('submit', async (e) => {
        e.preventDefault();
        const rawUrl = moodleUrlInput?.value.trim() || '';
        const rawToken = moodleTokenInput?.value.trim() || '';
        if (!rawUrl) {
          moodleStatusEl.className = 'api-key-verification api-key-verification-error';
          setLiveStatus(moodleStatusEl, 'Ingresa la dirección de Moodle para continuar.', true);
          return;
        }
        if (!rawToken && !state.moodleConfigured) {
          moodleStatusEl.className = 'api-key-verification api-key-verification-error';
          setLiveStatus(moodleStatusEl, 'Ingresa tu token personal de Moodle para continuar.', true);
          return;
        }

        const saveBtn = document.getElementById('btn-save-moodle');
        const originalLabel = saveBtn ? saveBtn.textContent : '';
        if (saveBtn) {
          saveBtn.disabled = true;
          saveBtn.textContent = 'Guardando…';
        }
        try {
          const payload = { baseUrl: rawUrl, siteName: state.verifiedMoodleSiteName || state.moodleSiteName || '' };
          if (typeof state.verifiedMoodleSupportsDirectPublish === 'boolean') {
            payload.supportsDirectPublish = state.verifiedMoodleSupportsDirectPublish;
          }
          if (rawToken) payload.token = rawToken;
          const res = await api.saveMoodleConfig(payload);
          if (res?.status !== 'ok') {
            if (moodleStatusEl) {
              moodleStatusEl.className = 'api-key-verification api-key-verification-error';
              setLiveStatus(moodleStatusEl, res?.message || 'No se pudo guardar la conexión con Moodle.', true);
            }
            return;
          }
          if (moodleTokenInput) moodleTokenInput.value = '';
          state.moodleConfigured = Boolean(res.configured);
          state.moodleBaseUrl = res.baseUrl || '';
          state.moodleMaskedToken = res.maskedToken || '';
          state.moodleSiteName = res.siteName || '';
          state.moodleSupportsDirectPublish = Boolean(res.supportsDirectPublish);
          state.verifiedMoodleSupportsDirectPublish = null;
          state.moodleStorageError = false;
          state.isEditingMoodle = false;

          const cb = state.onMoodleSuccessCallback;
          if (resolvedMode === 'moodle') {
            closeModal();
          } else {
            renderSettingsModal(resolvedMode);
          }
          window.uiMessage?.('Conexión con Moodle guardada de forma segura.', 'success');
          if (typeof cb === 'function') cb();
        } catch {
          if (moodleStatusEl) {
            moodleStatusEl.className = 'api-key-verification api-key-verification-error';
            setLiveStatus(moodleStatusEl, 'No se pudo guardar la conexión con Moodle de forma segura.', true);
          }
        } finally {
          if (saveBtn?.isConnected) {
            saveBtn.disabled = false;
            saveBtn.textContent = originalLabel;
          }
        }
      });
    }
  }

  // =========================================================================
  // INICIALIZACIÓN
  // =========================================================================

  // Aplicar tema inmediatamente (evita parpadeo de pantalla en blanco)
  applyTheme(state.currentTheme);

  // Escuchar cambios de preferencia del sistema si está en modo SYSTEM
  if (window.matchMedia) {
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleSystemChange = () => {
      if (state.currentTheme === THEMES.SYSTEM) {
        applyTheme(THEMES.SYSTEM);
      }
    };

    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', handleSystemChange);
    } else if (typeof mediaQuery.addListener === 'function') {
      mediaQuery.addListener(handleSystemChange);
    }
  }

  async function init() {
    await Promise.all([refreshStatus(), refreshMoodleStatus()]);

    // Conectar botón "Opciones" en el menú lateral
    const btnMenuSettings = document.getElementById('menu-opt-settings');
    if (btnMenuSettings) {
      btnMenuSettings.addEventListener('click', () => {
        const btnCloseMenu = document.getElementById('btn-close-menu');
        if (btnCloseMenu) btnCloseMenu.click();
        openSettingsModal();
      });
    }

  }

  window.configManager = {
    init,
    openSettingsModal,
    requireApiKey,
    openMoodleConfig,
    refreshStatus,
    refreshMoodleStatus,
    hasApiKey: () => state.hasKey,
    getApiKeyStatus: () => ({ hasKey: state.hasKey, maskedKey: state.maskedKey }),
    isMoodleConfigured: () => state.moodleConfigured,
    supportsMoodleDirectPublish: () => Boolean(state.moodleSupportsDirectPublish),
    getMoodleConfigStatus: () => ({
      configured: state.moodleConfigured,
      baseUrl: state.moodleBaseUrl,
      maskedToken: state.moodleMaskedToken,
      siteName: state.moodleSiteName,
      supportsDirectPublish: Boolean(state.moodleSupportsDirectPublish)
    }),
    onStatusChange: (callback) => {
      if (typeof callback === 'function') {
        state.listeners.push(callback);
        // Llamada inmediata con el estado actual
        callback({ hasKey: state.hasKey, maskedKey: state.maskedKey });
      }
    },
    getTheme: () => state.currentTheme,
    setTheme,
    THEMES
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
