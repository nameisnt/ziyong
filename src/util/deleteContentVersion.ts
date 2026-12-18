/** 带 id 的版本记录，五类写作 App 的版本结构都满足。 */
export interface ContentVersionRef {
  id: string;
}

export type DeleteContentVersionOutcome<TResult> =
  | { previousVersionId: string; result: TResult; status: 'deleted' }
  | { keptVersionId: string; removedCount: number; result: TResult; status: 'kept-only' }
  | { status: 'cancelled' }
  | { status: 'rejected' };

export interface DeleteContentVersionWithFallbackOptions<TVersion extends ContentVersionRef, TResult> {
  /** 删除成功后切到的相邻版本（通常是前一版）。 */
  activate?: (previous: TVersion) => void;
  /** 用户确认框；返回 true 才继续删除。 */
  confirm: (message: string, confirmLabel: string) => Promise<boolean>;
  confirmLabel?: string;
  /** 确认文案，或按「第几个 / 共几个」生成的文案。 */
  confirmMessage: (position: { index: number; total: number }) => string;
  /** 删除成功后跳转；调用方可从 result 里取新的当前版本 id。 */
  navigate?: (result: TResult, previous: TVersion) => void;
  notifySuccess?: (message: string) => void;
  /** 真正删除版本的 store 调用；返回 null 表示 store 拒绝（例如只剩一版）。 */
  remove: () => TResult | null;
  successMessage?: string;
  versionId: string;
  versions: TVersion[];
}

/**
 * 删除单个版本的统一流程：校验版本数量 → 确认 → 删除 → 切到前一版 → 跳转 → 提示。
 * 各 App 只需提供自己的 store 调用、文案和路由。
 */
export async function deleteContentVersionWithFallback<TVersion extends ContentVersionRef, TResult>(
  options: DeleteContentVersionWithFallbackOptions<TVersion, TResult>,
): Promise<DeleteContentVersionOutcome<TResult>> {
  const { versionId, versions } = options;
  if (versions.length <= 1) return { status: 'rejected' };
  const removedIndex = versions.findIndex(version => version.id === versionId);
  if (removedIndex < 0) return { status: 'rejected' };
  const previous = versions[(removedIndex - 1 + versions.length) % versions.length];
  const confirmed = await options.confirm(
    options.confirmMessage({ index: removedIndex + 1, total: versions.length }),
    options.confirmLabel ?? '删除此版本',
  );
  if (!confirmed) return { status: 'cancelled' };
  const result = options.remove();
  if (!result) return { status: 'rejected' };
  options.activate?.(previous);
  options.navigate?.(result, previous);
  if (options.successMessage) options.notifySuccess?.(options.successMessage);
  return { previousVersionId: previous.id, result, status: 'deleted' };
}

export interface DeleteContentVersionWithConfirmationOptions<
  TVersion extends ContentVersionRef,
  TResult,
> extends Omit<
    DeleteContentVersionWithFallbackOptions<TVersion, TResult>,
    'confirm' | 'confirmLabel' | 'confirmMessage' | 'successMessage'
  > {
  confirmLabel?: string;
  confirmMessage?: (position: { index: number; total: number }) => string;
  /** 手机端的确认弹窗（`phone.confirmNotice`）。 */
  confirmNotice: (message: string, options: { confirmLabel: string; kind: 'warning' }) => Promise<boolean>;
  /** 出现在提示与确认文案里的内容名，例如「书信」「主题」。 */
  entityLabel: string;
  /** 可选：仅保留当前版本（删除其余版本）的 store 调用。 */
  keepOnly?: () => TResult | null;
  note?: string;
  /** 可选：支持三选一（删除当前版本 / 仅保留当前版本 / 取消）的弹窗。 */
  selectNoticeOption?: (
    message: string,
    options: {
      actions: Array<{ id: string; label: string; role?: 'danger' | 'primary' | 'soft' }>;
      kind?: 'warning';
      title?: string;
    },
  ) => Promise<string | null>;
  successMessage?: string;
}

/**
 * 五类写作 App 的「删当前版本」入口共用：确认弹窗、默认文案与成功提示。
 * 若传入 keepOnly + selectNoticeOption，会在删除弹窗里同时提供「仅保留当前版本（删其余 N 版）」。
 */
export async function deleteContentVersionWithConfirmation<TVersion extends ContentVersionRef, TResult>(
  options: DeleteContentVersionWithConfirmationOptions<TVersion, TResult>,
): Promise<DeleteContentVersionOutcome<TResult>> {
  if (options.keepOnly && options.selectNoticeOption && options.versions.length > 1) {
    const currentIndex = options.versions.findIndex(version => version.id === options.versionId);
    if (currentIndex < 0) return { status: 'rejected' };
    const total = options.versions.length;
    const otherCount = total - 1;
    const message =
      options.confirmMessage?.({ index: currentIndex + 1, total }) ??
      `当前查看${options.entityLabel}版本 ${currentIndex + 1}/${total}，可删除当前版本，或仅保留当前版本并清理其余 ${otherCount} 个旧版本。`;
    const choice = await options.selectNoticeOption(message, {
      actions: [
        { id: 'keep-only', label: `仅保留当前（删其余 ${otherCount} 版）`, role: 'soft' },
        { id: 'cancel', label: '取消', role: 'soft' },
        { id: 'delete-current', label: options.confirmLabel ?? '删除此版本', role: 'danger' },
      ],
      kind: 'warning',
      title: `管理${options.entityLabel}版本`,
    });
    if (!choice || choice === 'cancel') return { status: 'cancelled' };
    if (choice === 'keep-only') {
      const result = options.keepOnly();
      if (!result) return { status: 'rejected' };
      const kept = options.versions[currentIndex]!;
      options.activate?.(kept);
      options.navigate?.(result, kept);
      options.notifySuccess?.(`已仅保留当前${options.entityLabel}版本，清理了 ${otherCount} 个旧版本`);
      return { keptVersionId: kept.id, removedCount: otherCount, result, status: 'kept-only' };
    }
    const previous = options.versions[(currentIndex - 1 + total) % total]!;
    const result = options.remove();
    if (!result) return { status: 'rejected' };
    options.activate?.(previous);
    options.navigate?.(result, previous);
    options.notifySuccess?.(options.successMessage ?? `已删除当前${options.entityLabel}版本`);
    return { previousVersionId: previous.id, result, status: 'deleted' };
  }

  return deleteContentVersionWithFallback({
    ...options,
    confirm: (message, confirmLabel) => options.confirmNotice(message, { confirmLabel, kind: 'warning' }),
    confirmLabel: options.confirmLabel ?? '删除此版本',
    confirmMessage:
      options.confirmMessage ??
      (({ index, total }) =>
        `要删除当前查看的${options.entityLabel}版本 ${index}/${total} 吗？${options.note ?? ''}`.trim()),
    successMessage: options.successMessage ?? `已删除当前${options.entityLabel}版本`,
  });
}
