import AppRoot from '@/App.vue';
import { installWorkbenchAutoRunner } from '@/apps/workbench/runner';
import { applyCurrentPhoneDataVersion } from '@/core/currentDataVersion';
import { ensureNativeLauncher, syncNativeLauncherVisibility } from '@/core/nativeLauncher';
import { ensurePhoneAppsRegistered } from '@/data/apps';
import { usePhoneStore } from '@/store/phone';
import { useSettingsStore } from '@/store/settings';
import { useGenerationAliasesStore } from '@/store/generationAliases';
import { useNativePresetGroups } from '@/apps/preset-manager/nativeGroups';
import { usePresetLinkStore } from '@/apps/preset-link/store';
import { installChatBranchInheritance } from '@/util/chatBranchInheritance';
import { scheduleIdleTask } from '@/util/idleTask';
import { migrateAllLegacyInlineScopes } from '@/util/storageCleanup';
// eslint-disable-next-line import-x/no-nodejs-modules
import { saveSettingsDebounced } from '@sillytavern/script';
import { extension_settings } from '@sillytavern/scripts/extensions';
import { App } from 'vue';

const ROOT_ID = 'phone-creative-root';

type PhonePluginState = {
  app: App<Element> | null;
  root: HTMLDivElement | null;
  initialized: boolean;
};

declare global {
  interface Window {
    __sillytavernPhonePluginState__?: PhonePluginState;
    __sillytavernPhoneOpen__?: () => void;
    __sillytavernPhoneSyncNativeLauncher__?: () => void;
  }
}

declare module 'vue' {
  interface ComponentCustomProperties {
    t: typeof t;
  }
}

const i18n = {
  install: (app: App) => {
    app.config.globalProperties.t = t;
  },
};

function getPluginState(): PhonePluginState {
  if (!window.__sillytavernPhonePluginState__) {
    window.__sillytavernPhonePluginState__ = {
      app: null,
      root: null,
      initialized: false,
    };
  }
  return window.__sillytavernPhonePluginState__;
}

function ensureRoot() {
  let root = document.getElementById(ROOT_ID) as HTMLDivElement | null;
  if (!root) {
    root = document.createElement('div');
    root.id = ROOT_ID;
    document.body.appendChild(root);
  }
  return root;
}

export function initPhoneLifecycle() {
  if (applyCurrentPhoneDataVersion(extension_settings as Record<string, unknown>)) {
    void saveSettingsDebounced();
  }
  ensurePhoneAppsRegistered();
  const state = getPluginState();
  ensureNativeLauncher(() => window.__sillytavernPhoneOpen__?.());
  window.__sillytavernPhoneSyncNativeLauncher__ = syncNativeLauncherVisibility;
  if (state.initialized && state.root?.isConnected) {
    installWorkbenchAutoRunner();
    syncNativeLauncherVisibility();
    return state;
  }

  try {
    const root = ensureRoot();
    const pinia = createPinia();
    const app = createApp(AppRoot);
    app.use(pinia);
    app.use(i18n);
    app.mount(root);
    const phone = usePhoneStore(pinia);
    const stopSystemThemeSync = useSettingsStore(pinia).installSystemThemeSync();
    app.onUnmount(stopSystemThemeSync);
    const stopBranchInheritance = installChatBranchInheritance(pinia, () => phone.syncCurrentTavernScope(true));
    app.onUnmount(stopBranchInheritance);
    void usePresetLinkStore(pinia).switchScope(phone.currentTavernScopeKey);
    useGenerationAliasesStore(pinia);
    void useNativePresetGroups(pinia)
      .ensureReady()
      .catch(error => console.error(error));
    window.__sillytavernPhoneOpen__ = () => {
      phone.openPhone();
      window.setTimeout(syncNativeLauncherVisibility, 0);
    };

    state.app = app;
    state.root = root;
    state.initialized = true;
    installWorkbenchAutoRunner();
    window.setTimeout(syncNativeLauncherVisibility, 0);
    scheduleIdleTask(() => {
      void migrateAllLegacyInlineScopes().catch(error => {
        console.warn('[功能性阅读器] 后台迁移聊天数据文件失败', error);
      });
    }, 4000);
  } catch (error) {
    console.error('[功能性阅读器] 初始化失败', error);
    const message = error instanceof Error ? error.message : String(error);
    toastr?.error?.(`功能性阅读器初始化失败：${message}`);
  }
  return state;
}
