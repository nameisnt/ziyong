import { getPhoneApp } from '@/core/appLayout';
import { acknowledgeRelease, RUNNING_VERSION } from '@/core/releaseInfo';
// eslint-disable-next-line import-x/no-nodejs-modules
import { saveSettingsDebounced } from '@sillytavern/script';
import { extension_settings } from '@sillytavern/scripts/extensions';
import { getRegisteredPhoneAppScopeSwitchHandler, getRegisteredPhoneAppScopeSwitchHandlers } from '@/core/appRegistry';
import { areChatScopeKeysEquivalent, getCurrentChatScopeKey, isPlaceholderChatScopeKey } from '@/store/chatScoped';
import { getOptionalGlobalFunction, getOptionalGlobalValue, onTavernEvent } from '@/util/runtime';

export interface PhoneHomeSourceContext {
  folderId?: string;
  pageIndex: number;
}

export interface PhoneRoute {
  appId: string;
  homeSource?: PhoneHomeSourceContext;
  page: string;
  title: string;
  params?: Record<string, string>;
  origin?: 'home' | 'favorites';
}

export interface PhoneViewingScopeMeta {
  chatTitle: string;
  ownerName: string;
}

interface PhoneNavigationOptions {
  skipConfirm?: boolean;
}

export type PhonePreviewSessionStatus = 'dirty' | 'generating' | 'saved' | 'unsaved';

export interface PhonePreviewSessionRegistration {
  appId: string;
  getStatus: () => null | PhonePreviewSessionStatus;
  page: string;
}

type PhoneNavigationGuardResult =
  | boolean
  | {
      allow: boolean;
      skipPreviewConfirm?: boolean;
    };
type PhoneNavigationGuard = () => PhoneNavigationGuardResult | Promise<PhoneNavigationGuardResult>;

export type PhoneNoticeKind = 'error' | 'info' | 'success' | 'warning';

export interface PhoneNotice {
  actions?: PhoneNoticeAction[];
  id: string;
  input?: PhoneNoticeInputField;
  inputValue?: string;
  kind: PhoneNoticeKind;
  message: string;
  title: string;
}

export interface PhoneNoticeAction {
  id: string;
  label: string;
  role?: 'danger' | 'primary' | 'soft';
  value?: boolean;
}

export interface PhoneNoticeInput {
  actions?: PhoneNoticeAction[];
  input?: PhoneNoticeInputField;
  kind?: PhoneNoticeKind;
  message: string;
  timeoutMs?: number;
  title?: string;
}

export interface PhoneNoticeInputField {
  placeholder?: string;
  value?: string;
}

export interface PhoneConfirmOptions {
  cancelLabel?: string;
  confirmLabel?: string;
  dedupeKey?: string;
  kind?: PhoneNoticeKind;
  title?: string;
}

export interface PhonePromptOptions extends PhoneConfirmOptions {
  initialValue?: string;
  placeholder?: string;
}

export interface PhoneSelectOptions {
  actions: Array<{ id: string; label: string; role?: 'danger' | 'primary' | 'soft' }>;
  dedupeKey?: string;
  kind?: PhoneNoticeKind;
  title?: string;
}

export const usePhoneStore = defineStore('phone', () => {
  const isOpen = ref(false);
  const dataRefreshVersion = ref(0);
  const stack = ref<PhoneRoute[]>([{ appId: 'home', page: 'home', title: '功能性阅读器' }]);
  const currentTavernScopeKey = ref(getCurrentChatScopeKey());
  const viewingScopeKey = ref(currentTavernScopeKey.value);
  // 打开过的 App 才需要跟着查看作用域切数据；未打开的 App 保持惰性，避免为了切作用域实例化全部 store。
  // 例外是标记了 scopeSwitchMode: 'always' 的 App（引用来源、后台联动），它们在任何作用域变化时都要跟上。
  const activatedAppIds = new Set<string>();
  const viewingScopeMeta = ref<PhoneViewingScopeMeta>(createDefaultScopeMeta(viewingScopeKey.value));
  const notices = ref<PhoneNotice[]>([]);
  const previewLeaveConfirming = ref(false);
  const navigationLeaveConfirming = ref(false);
  const navigationGuards = new Map<string, PhoneNavigationGuard>();
  const previewSessions = new Map<string, PhonePreviewSessionRegistration>();
  const noticeTimers = new Map<string, number>();
  const noticeResolvers = new Map<string, (value: boolean) => void>();
  const noticePromptResolvers = new Map<string, (value: null | string) => void>();
  const noticeOptionResolvers = new Map<string, (value: string | null) => void>();
  const pendingConfirmKeys = new Set<string>();

  const currentRoute = computed<PhoneRoute>(
    () => stack.value[stack.value.length - 1] ?? { appId: 'home', page: 'home', title: '功能性阅读器' },
  );
  const canGoBack = computed(() => stack.value.length > 1);
  const currentApp = computed(() =>
    currentRoute.value.appId === 'home' ? null : getPhoneApp(currentRoute.value.appId),
  );
  const currentTitle = computed(() => currentRoute.value.title);
  const isViewingCurrentChat = computed(() =>
    areChatScopeKeysEquivalent(viewingScopeKey.value, currentTavernScopeKey.value),
  );

  function createDefaultScopeMeta(scopeKey: string): PhoneViewingScopeMeta {
    const marker = ':chat:';
    const index = scopeKey.lastIndexOf(marker);
    if (index < 0) {
      return formatScopeMetaParts(scopeKey || '未知角色', '未选择聊天');
    }
    const owner = scopeKey.slice(0, index);
    const separator = owner.indexOf(':');
    return formatScopeMetaParts(
      separator >= 0 ? owner.slice(separator + 1) : owner,
      scopeKey.slice(index + marker.length),
    );
  }

  function formatScopeMetaParts(ownerName: string, chatTitle: string): PhoneViewingScopeMeta {
    return {
      chatTitle: chatTitle === '__no_chat__' ? '正在读取当前聊天' : chatTitle || '未命名聊天',
      ownerName: resolveOwnerDisplayName(ownerName),
    };
  }

  function resolveOwnerDisplayName(ownerName: string) {
    const normalized = ownerName.trim();
    const currentCharacterName =
      getOptionalGlobalFunction<() => string | null | undefined>('getCurrentCharacterName')?.()?.trim();
    const currentCharacterId = String(
      getOptionalGlobalFunction<() => number | string | null | undefined>('getCurrentCharacterId')?.() ??
        getOptionalGlobalValue('this_chid') ??
        '',
    );
    if (normalized === '__no_character__') return currentCharacterName || '当前角色';
    if (currentCharacterName && normalized === currentCharacterId) return currentCharacterName;

    const characterIndex = Number(normalized);
    const runtimeCharacters = getOptionalGlobalValue<unknown[]>('characters');
    const character =
      Number.isInteger(characterIndex) && Array.isArray(runtimeCharacters) ? runtimeCharacters[characterIndex] : null;
    if (character && typeof character === 'object') {
      const record = character as Record<string, unknown>;
      if (typeof record.name === 'string' && record.name.trim()) return record.name.trim();
    }

    return normalized || '未知角色';
  }

  async function applyViewingScope(scopeKey: string) {
    // 当前页面和打开过的 App 都要跟着切，否则在首页切作用域后，缓存中的 App 会继续拿着旧聊天的数据。
    const handlers = new Map<string, { switchScope: (scopeKey: string) => void | Promise<void> }>();
    for (const appId of [currentRoute.value.appId, ...activatedAppIds]) {
      for (const item of getRegisteredPhoneAppScopeSwitchHandlers(appId)) {
        handlers.set(item.app.id, item);
      }
    }
    const pending = [...handlers.entries()];
    const results = await Promise.allSettled(pending.map(([, item]) => Promise.resolve(item.switchScope(scopeKey))));
    results.forEach((result, index) => {
      if (result.status === 'rejected') {
        const reason = result.reason;
        noticeError(`切换「${pending[index][0]}」的聊天范围失败：${reason instanceof Error ? reason.message : String(reason)}`);
      }
    });
  }

  function activateAppScope(appId: string) {
    activatedAppIds.add(appId);
    const switchScope = getRegisteredPhoneAppScopeSwitchHandler(appId);
    if (!switchScope) return;
    void Promise.resolve(switchScope(viewingScopeKey.value)).catch(error => {
      noticeError(`切换 App 聊天范围失败：${error instanceof Error ? error.message : String(error)}`);
    });
  }

  async function setViewingScope(scopeKey: string, meta?: Partial<PhoneViewingScopeMeta>, forceApply = false) {
    const normalizedScopeKey = areChatScopeKeysEquivalent(scopeKey, currentTavernScopeKey.value)
      ? currentTavernScopeKey.value
      : scopeKey;
    const scopeChanged = normalizedScopeKey !== viewingScopeKey.value;
    const nextMeta = {
      ...createDefaultScopeMeta(normalizedScopeKey),
      ...meta,
    };
    viewingScopeKey.value = normalizedScopeKey;
    viewingScopeMeta.value = nextMeta;
    if (!scopeChanged && !forceApply) return;
    await applyViewingScope(normalizedScopeKey);
  }

  async function syncCurrentTavernScope(forceViewCurrent = false, forceApply = false) {
    const previousScopeKey = currentTavernScopeKey.value;
    const wasViewingCurrent =
      areChatScopeKeysEquivalent(viewingScopeKey.value, previousScopeKey) ||
      isPlaceholderChatScopeKey(viewingScopeKey.value);
    const nextScopeKey = getCurrentChatScopeKey();
    currentTavernScopeKey.value = nextScopeKey;
    if (!forceViewCurrent && !wasViewingCurrent) return;
    // 调用方多为不等待结果的同步入口：切换失败在这里收口，避免变成未处理的 Promise 拒绝。
    try {
      await setViewingScope(nextScopeKey, undefined, forceApply);
    } catch (error) {
      noticeError(`切换聊天范围失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async function returnToCurrentScope() {
    await syncCurrentTavernScope(true);
  }

  function getTavernJumpTarget() {
    const marker = ':chat:';
    const index = viewingScopeKey.value.lastIndexOf(marker);
    if (index < 0) return null;
    const owner = viewingScopeKey.value.slice(0, index);
    const ownerSeparator = owner.indexOf(':');
    const kind = ownerSeparator >= 0 ? owner.slice(0, ownerSeparator) : 'char';
    const ownerId = ownerSeparator >= 0 ? owner.slice(ownerSeparator + 1) : owner;
    const characterId = Number(ownerId);
    const chatId = viewingScopeKey.value.slice(index + marker.length);
    if (!chatId || chatId === '__no_chat__') return null;
    return {
      chatId,
      characterId: Number.isInteger(characterId) && characterId >= 0 ? characterId : null,
      kind: kind === 'group' ? ('group' as const) : ('char' as const),
      ownerId,
      ownerName: viewingScopeMeta.value.ownerName,
      scopeKey: viewingScopeKey.value,
    };
  }

  function openPhone() {
    isOpen.value = true;
    // 重新打开面板时按当前查看作用域激活所在页面，避免缓存中的 App 用旧聊天的数据继续显示。
    activateAppScope(currentRoute.value.appId);
    if (acknowledgeRelease(extension_settings)) {
      noticeInfo(`本版更新说明可在设置的“更新”标签页中查看。`, {
        title: `功能性阅读器 ${RUNNING_VERSION}`,
      });
      void saveSettingsDebounced();
    }
    void syncCurrentTavernScope();
  }

  function closePhoneNow() {
    isOpen.value = false;
    clearNotices();
  }

  function registerNavigationGuard(guard: PhoneNavigationGuard) {
    const id = `phone_navigation_guard_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    navigationGuards.set(id, guard);
    return () => navigationGuards.delete(id);
  }

  function registerPreviewSession(session: PhonePreviewSessionRegistration) {
    const id = `phone_preview_session_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    previewSessions.set(id, session);
    return () => previewSessions.delete(id);
  }

  async function confirmPreviewLeave(options: PhoneNavigationOptions = {}) {
    if (options.skipConfirm) return true;
    const statuses = [...previewSessions.values()]
      .filter(session => session.appId === currentRoute.value.appId && session.page === currentRoute.value.page)
      .map(session => session.getStatus())
      .filter((status): status is PhonePreviewSessionStatus => status !== null);
    if (!statuses.length || statuses.every(status => status === 'saved')) return true;
    if (previewLeaveConfirming.value) return false;
    previewLeaveConfirming.value = true;
    try {
      return await confirmNotice('当前预览还未保存，离开后将丢失这次生成结果。确定离开吗？', {
        cancelLabel: '继续编辑',
        confirmLabel: '离开',
        kind: 'warning',
        title: '离开预览？',
      });
    } finally {
      previewLeaveConfirming.value = false;
    }
  }

  async function confirmNavigationLeave(options: PhoneNavigationOptions = {}) {
    if (options.skipConfirm) return true;
    if (navigationLeaveConfirming.value) return false;
    navigationLeaveConfirming.value = true;
    try {
      let skipPreviewConfirm = false;
      for (const guard of navigationGuards.values()) {
        const result = await guard();
        if (typeof result === 'boolean') {
          if (!result) return false;
          continue;
        }
        if (!result.allow) return false;
        skipPreviewConfirm ||= Boolean(result.skipPreviewConfirm);
      }
      if (skipPreviewConfirm) return true;
      return await confirmPreviewLeave(options);
    } finally {
      navigationLeaveConfirming.value = false;
    }
  }

  async function canLeaveCurrentPage(options: PhoneNavigationOptions, actionLabel: string) {
    // 导航守卫来自各 App，异常不应以未处理的 Promise 拒绝冒到点击事件里。
    try {
      return await confirmNavigationLeave(options);
    } catch (error) {
      noticeError(`${actionLabel}失败：${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  }

  async function closePhone(options: PhoneNavigationOptions = {}) {
    if (!(await canLeaveCurrentPage(options, '关闭面板'))) return;
    closePhoneNow();
  }

  async function goHome(options: PhoneNavigationOptions = {}) {
    if (!(await canLeaveCurrentPage(options, '返回首页'))) return;
    stack.value = [{ appId: 'home', page: 'home', title: '功能性阅读器' }];
  }

  async function goBack(options: PhoneNavigationOptions = {}) {
    if (!(await canLeaveCurrentPage(options, '返回上一页'))) return;
    if (stack.value.length > 1) {
      const previousAppId = currentRoute.value.appId;
      stack.value = stack.value.slice(0, -1);
      if (currentRoute.value.appId !== previousAppId && currentRoute.value.appId !== 'home') {
        activateAppScope(currentRoute.value.appId);
      }
      return;
    }
    closePhoneNow();
  }

  function recordHomeSource(source: PhoneHomeSourceContext) {
    const route = currentRoute.value;
    if (route.appId !== 'home') return;
    const pageIndex = Math.max(0, Math.trunc(source.pageIndex));
    const folderId = source.folderId?.trim() || undefined;
    stack.value = [
      ...stack.value.slice(0, -1),
      {
        ...route,
        homeSource: folderId ? { folderId, pageIndex } : { pageIndex },
      },
    ];
  }

  function openApp(appId: string) {
    const app = getPhoneApp(appId);
    if (!app) return;
    isOpen.value = true;

    if (currentRoute.value.appId === appId && currentRoute.value.page === app.defaultRoute) return;
    activateAppScope(appId);
    stack.value = [...stack.value, { appId, page: app.defaultRoute, title: app.name }];
  }

  function pushRoute(
    appId: string,
    page: string,
    title: string,
    params?: Record<string, string>,
    origin?: 'home' | 'favorites',
  ) {
    const app = getPhoneApp(appId);
    if (!app) return;
    isOpen.value = true;
    activateAppScope(appId);
    stack.value = [...stack.value, { appId, page, title, params, origin }];
  }

  function pushPage(page: string, title: string, params?: Record<string, string>, origin?: 'home' | 'favorites') {
    if (currentRoute.value.appId === 'home') return;
    stack.value = [...stack.value, { appId: currentRoute.value.appId, page, title, params, origin }];
  }

  function replacePage(page: string, title: string, params?: Record<string, string>, origin?: 'home' | 'favorites') {
    if (currentRoute.value.appId === 'home') return;
    const nextRoute: PhoneRoute = { appId: currentRoute.value.appId, page, title, params, origin };
    const previousRoute = stack.value.at(-2);
    const comparableParams = (route: PhoneRoute) =>
      Object.entries(route.params ?? {})
        .filter(([key]) => key !== 'versionId')
        .sort(([left], [right]) => left.localeCompare(right));
    const replacesSameLogicalRoute =
      previousRoute?.appId === nextRoute.appId &&
      previousRoute.page === nextRoute.page &&
      JSON.stringify(comparableParams(previousRoute)) === JSON.stringify(comparableParams(nextRoute));
    stack.value = replacesSameLogicalRoute
      ? [...stack.value.slice(0, -2), nextRoute]
      : [...stack.value.slice(0, -1), nextRoute];
  }

  function replaceRoute(appId: string, page: string, title: string, params?: Record<string, string>) {
    const app = getPhoneApp(appId);
    if (!app) return;
    isOpen.value = true;
    activateAppScope(appId);
    stack.value = [...stack.value.slice(0, -1), { appId, page, title, params }];
  }

  async function presentGeneratedPage(appId: string, page: string, title: string, params?: Record<string, string>) {
    try {
      const current = currentRoute.value;
      const stillGenerating = current.appId === appId && current.page.toLocaleLowerCase().includes('generate');
      if (stillGenerating) {
        replacePage(page, title, params);
        return true;
      }

      const isFailedDraft = page === 'failed-draft';
      const isPreview = page === 'preview' || page.endsWith('-preview');
      const shouldOpen = await confirmNotice(
        isFailedDraft
          ? '生成内容已保存为失败草稿，可以立即前往修复。'
          : isPreview
            ? '生成已经完成，结果已保存到预览草稿。'
            : '生成已经完成并保存，可以立即查看结果。',
        {
          cancelLabel: '稍后处理',
          confirmLabel: isFailedDraft ? '修复草稿' : isPreview ? '查看预览' : '查看结果',
          dedupeKey: `generation:${appId}:${page}:${JSON.stringify(params ?? {})}`,
          kind: isFailedDraft ? 'warning' : 'success',
          title: isFailedDraft ? '生成需要处理' : '生成完成',
        },
      );
      if (!shouldOpen) return false;
      pushRoute(appId, page, title, params);
      return true;
    } catch (error) {
      // 生成结果已落盘，跳转失败只需提示，不能让调用方拿到未处理的拒绝。
      noticeError(`打开生成结果失败：${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  }

  function resetPhoneState() {
    closePhoneNow();
    clearNotices();
    void goHome({ skipConfirm: true });
  }

  function createNoticeId() {
    return `phone_notice_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  function dismissNotice(noticeId: string, value = false, selectedActionId: string | null = null) {
    const timer = noticeTimers.get(noticeId);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      noticeTimers.delete(noticeId);
    }
    const resolver = noticeResolvers.get(noticeId);
    if (resolver) {
      resolver(value);
      noticeResolvers.delete(noticeId);
    }
    const promptResolver = noticePromptResolvers.get(noticeId);
    if (promptResolver) {
      const notice = notices.value.find(item => item.id === noticeId);
      promptResolver(value ? (notice?.inputValue ?? '') : null);
      noticePromptResolvers.delete(noticeId);
    }
    const optionResolver = noticeOptionResolvers.get(noticeId);
    if (optionResolver) {
      optionResolver(selectedActionId);
      noticeOptionResolvers.delete(noticeId);
    }
    notices.value = notices.value.filter(notice => notice.id !== noticeId);
  }

  function clearNotices() {
    noticeTimers.forEach(timer => window.clearTimeout(timer));
    noticeResolvers.forEach(resolve => resolve(false));
    noticePromptResolvers.forEach(resolve => resolve(null));
    noticeOptionResolvers.forEach(resolve => resolve(null));
    noticeTimers.clear();
    noticeResolvers.clear();
    noticePromptResolvers.clear();
    noticeOptionResolvers.clear();
    pendingConfirmKeys.clear();
    notices.value = [];
  }

  function showNotice(input: PhoneNoticeInput) {
    const id = createNoticeId();
    const kind = input.kind ?? 'info';
    const retainedNotices = notices.value.slice(-2);
    const retainedIds = new Set(retainedNotices.map(notice => notice.id));
    notices.value.filter(notice => !retainedIds.has(notice.id)).forEach(notice => dismissNotice(notice.id));
    notices.value = [
      ...retainedNotices,
      {
        actions: input.actions,
        id,
        input: input.input,
        inputValue: input.input?.value ?? '',
        kind,
        message: input.message,
        title: input.title || defaultNoticeTitle(kind),
      },
    ];

    const timeoutMs = input.timeoutMs ?? 3200;
    if (timeoutMs > 0) {
      noticeTimers.set(
        id,
        window.setTimeout(() => dismissNotice(id), timeoutMs),
      );
    }
    return id;
  }

  function defaultNoticeTitle(kind: PhoneNoticeKind) {
    if (kind === 'success') return '完成';
    if (kind === 'warning') return '提示';
    if (kind === 'error') return '出错';
    return '提示';
  }

  function noticeInfo(message: string, options: Omit<PhoneNoticeInput, 'kind' | 'message'> = {}) {
    return showNotice({ ...options, kind: 'info', message });
  }

  function noticeWarning(message: string, options: Omit<PhoneNoticeInput, 'kind' | 'message'> = {}) {
    return showNotice({ ...options, kind: 'warning', message });
  }

  function noticeSuccess(message: string, options: Omit<PhoneNoticeInput, 'kind' | 'message'> = {}) {
    return showNotice({ ...options, kind: 'success', message });
  }

  function noticeError(message: string, options: Omit<PhoneNoticeInput, 'kind' | 'message'> = {}) {
    return showNotice({ ...options, kind: 'error', message });
  }

  function chooseNoticeAction(noticeId: string, actionId: string) {
    const notice = notices.value.find(item => item.id === noticeId);
    const action = notice?.actions?.find(item => item.id === actionId);
    dismissNotice(noticeId, action?.value ?? false, action ? action.id : null);
  }

  function updateNoticeInput(noticeId: string, value: string) {
    notices.value = notices.value.map(notice => (notice.id === noticeId ? { ...notice, inputValue: value } : notice));
  }

  function confirmNotice(message: string, options: PhoneConfirmOptions = {}) {
    const dedupeKey = options.dedupeKey || `${options.title || '确认操作'}\n${message}`;
    if (pendingConfirmKeys.has(dedupeKey)) return Promise.resolve(false);
    pendingConfirmKeys.add(dedupeKey);
    const confirmation = new Promise<boolean>(resolve => {
      const noticeId = showNotice({
        actions: [
          {
            id: 'cancel',
            label: options.cancelLabel || '取消',
            role: 'soft',
            value: false,
          },
          {
            id: 'confirm',
            label: options.confirmLabel || '确认',
            role: options.kind === 'error' || options.kind === 'warning' ? 'danger' : 'primary',
            value: true,
          },
        ],
        kind: options.kind ?? 'warning',
        message,
        timeoutMs: 0,
        title: options.title || '确认操作',
      });
      noticeResolvers.set(noticeId, resolve);
    });
    void confirmation.finally(() => pendingConfirmKeys.delete(dedupeKey));
    return confirmation;
  }

  function promptNotice(message: string, options: PhonePromptOptions = {}) {
    return new Promise<null | string>(resolve => {
      const noticeId = showNotice({
        actions: [
          {
            id: 'cancel',
            label: options.cancelLabel || '取消',
            role: 'soft',
            value: false,
          },
          {
            id: 'confirm',
            label: options.confirmLabel || '确认',
            role: 'primary',
            value: true,
          },
        ],
        input: {
          placeholder: options.placeholder,
          value: options.initialValue ?? '',
        },
        kind: options.kind ?? 'info',
        message,
        timeoutMs: 0,
        title: options.title || '输入内容',
      });
      noticePromptResolvers.set(noticeId, resolve);
    });
  }

  function selectNoticeOption(message: string, options: PhoneSelectOptions) {
    const dedupeKey = options.dedupeKey || `${options.title || '请选择操作'}\n${message}`;
    if (pendingConfirmKeys.has(dedupeKey)) return Promise.resolve<string | null>(null);
    pendingConfirmKeys.add(dedupeKey);
    const selection = new Promise<string | null>(resolve => {
      const noticeId = showNotice({
        actions: options.actions.map(action => ({
          id: action.id,
          label: action.label,
          role: action.role ?? 'soft',
          value: action.id !== 'cancel',
        })),
        kind: options.kind ?? 'warning',
        message,
        timeoutMs: 0,
        title: options.title || '请选择操作',
      });
      noticeOptionResolvers.set(noticeId, resolve);
    });
    void selection.finally(() => pendingConfirmKeys.delete(dedupeKey));
    return selection;
  }

  let chatChangedSyncTimer: number | null = null;
  let chatChangedGoHomeSuppressDepth = 0;
  async function runWithoutChatChangedGoHome<T>(action: () => Promise<T>): Promise<T> {
    chatChangedGoHomeSuppressDepth += 1;
    try {
      return await action();
    } finally {
      chatChangedGoHomeSuppressDepth = Math.max(0, chatChangedGoHomeSuppressDepth - 1);
    }
  }
  const stopChatChanged = onTavernEvent('CHAT_CHANGED', () => {
    if (chatChangedSyncTimer !== null) window.clearTimeout(chatChangedSyncTimer);
    chatChangedSyncTimer = window.setTimeout(() => {
      chatChangedSyncTimer = null;
      void syncCurrentTavernScope(true, true);
    }, 0);
    if (chatChangedGoHomeSuppressDepth === 0) {
      void goHome({ skipConfirm: true });
    }
  });
  onScopeDispose(() => {
    if (chatChangedSyncTimer !== null) window.clearTimeout(chatChangedSyncTimer);
    stopChatChanged.stop();
  });

  function markPhoneDataRefreshed() {
    dataRefreshVersion.value += 1;
  }

  return {
    canGoBack,
    chooseNoticeAction,
    clearNotices,
    closePhone,
    confirmNotice,
    currentApp,
    currentRoute,
    currentTitle,
    currentTavernScopeKey,
    dataRefreshVersion,
    dismissNotice,
    getTavernJumpTarget,
    goBack,
    goHome,
    isViewingCurrentChat,
    isOpen,
    markPhoneDataRefreshed,
    noticeError,
    noticeInfo,
    noticeSuccess,
    noticeWarning,
    notices,
    openApp,
    openPhone,
    promptNotice,
    presentGeneratedPage,
    pushPage,
    pushRoute,
    recordHomeSource,
    registerNavigationGuard,
    registerPreviewSession,
    replacePage,
    replaceRoute,
    resetPhoneState,
    returnToCurrentScope,
    runWithoutChatChangedGoHome,
    selectNoticeOption,
    setViewingScope,
    syncCurrentTavernScope,
    stack,
    updateNoticeInput,
    viewingScopeKey,
    viewingScopeMeta,
  };
});
