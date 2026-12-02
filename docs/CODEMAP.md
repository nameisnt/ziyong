# CODEMAP

本文件描述当前真实代码结构和主要数据流，面向后续开发快速定位。它来自当前源码扫描，不从 archive 旧方案推断。

## 入口与挂载

- `src/index.ts`：扩展入口，设置 build marker，安装原生应急入口，调用 `initPanel()`。
- `src/panel.ts`：薄入口，只调用 `initPhoneLifecycle()`。
- `src/core/phoneLifecycle.ts`：创建或复用 DOM root，注册 App，创建 Vue + Pinia，挂载 `App.vue`，安装 workbench auto
  runner 和 native launcher。
- `src/App.vue`：把菜单入口 Teleport 到 `#extensionsMenu` 下的 `#pc_reader_wand_container`，把 `PhoneOverlay` 和
  `FloatingBall` Teleport 到 body；缓存已连接的菜单目标，监听聊天切换、聊天改名、楼层备份和生成可见性恢复。
- 酒馆原生拓展程序设置页不挂载插件配置面板；主题、悬浮球和主页布局设置统一由手机内部设置 App 管理。
- `src/components/PhoneOverlay.vue`：手机壳、顶栏、通知、路由组件渲染、主题变量、字体、纸张纹理和窗口位置；手机关闭时不挂载主页，App
  `KeepAlive` 最多缓存 3 个页面。
- `src/store/phone.ts`：手机打开/关闭、路由栈、返回保护、预览离开确认、通知、当前酒馆 scope、查看 scope 与 scope
  switch。

- `src/core/releaseInfo.ts`：从打包时的 manifest 取得运行版本、维护本版说明与全局已提示版本；`phone.openPhone()` 只进行本地一次提示。
- `src/apps/settings/SettingsReleasePanel.vue`：设置的首个“更新”标签页；手动调用 `extension-transfer/api.ts` 按实际安装目录和范围检查本插件，安装操作仍进入扩展迁移。

## App 注册

- `src/core/appRegistry.ts`：`PhoneAppModule`
  类型和注册表；提供 App、组件、备份域、生成动作、提示词、引用、收藏、统计、内容转换、恢复项等聚合查询。
- `src/data/apps.ts`：先注册 `BUILTIN_PHONE_APP_MODULES`，再自动加载 `src/apps/*/index.ts`；最后执行教程目录校验。
- `src/apps/builtin.ts`：显式组合核心内置 App：`summary`、`diary`、`extras`、`forum`、`theater`、`letters`、`workbench`、`favorites`、`prompts`、`stats`、`archive`、`reader`、`recovery`、`bagu`、`settings`；页面组件使用
  `defineAsyncComponent` 动态导入。
- `src/apps/*/index.ts`：独立 App 注册入口，例如
  `app-builder`、`card-writer`、`entry-library`、`macro-builder`、`preset-link`、`preset-manager`、`profiles`、`recovery`、`world-slots`、`worldbook-link`
  等；注册模块及能力提供者同步加载，根页面组件按首次打开加载。
- `src/core/appLayout.ts`：默认首页分组、固定五项 Dock、组内排序、批量换组、新建分组、内部 folder token、layout
  v4 一次迁移和 normalization；未归类 App 自动进入插件工具，持久化字段仍名为 `folders`，界面统一称“分组”。

## 目录结构

- `src/apps/<domain>/`：业务 App 根组件、专属页面、域内 store/generation/api/composable。
- `src/components/`：跨业务共享 UI、手机壳内部组件、生成/阅读/详情/引用/迁移/弹层控件。
- `src/components/home/`：`PhoneHome` 的已拆分内部模块，包括活动页、只读布局投影和顶部上下文条。
- `src/components/PhoneHome.vue`：首页按当前聊天、固定任务区、搜索、横向触控分组标签、当前分组完整 App 网格和固定 Dock 渲染；主页网格长按拖拽调整组内顺序，管理弹窗多选 App 后换组或新建分组，来源路由只恢复选中分组。
- `src/store/`：跨域 Pinia store 和共享持久化 store。
- `src/core/`：注册、生命周期、生成服务、布局、运行器和跨域核心服务。
- `src/util/`：SillyTavern 运行时包装、备份/迁移、生成辅助、阅读解析、聊天作用域、内容转换等共享工具。
- `src/util/retiredDataCleanup.ts`：插件启动时删除已退役场景编排、剧情梳理和旧资料关系字段，不做旧数据迁移。
- `src/type/`：Zod schema 和共享类型。
- `src/testing/visual/` 与 `scripts/unit/`：视觉场景、运行夹具和契约测试。
- `dist/`：正式扩展构建产物；入口脚本、样式和入口引用的图片等静态资源必须作为一个完整目录发布。

## 状态与持久化

- 全局设置读取/写入 `extension_settings`，字段定义分散在各 store 或类型文件中。
- 聊天作用域数据通过 `src/store/chatScoped.ts` 的 `useChatScopedDomain` 管理，持久化结构为
  `__chatScoped + legacyScopeMigrations + scopes`。
- 当前 scope key 来自 SillyTavern 当前角色/群组和聊天 id，格式近似 `char:<owner>:chat:<chat>` 或
  `group:<owner>:chat:<chat>`。
- 切换聊天时，`phone.syncCurrentTavernScope()` 和各 App 的 `scopeSwitchHandler` 负责切换 store 数据。
- 预设绑定在 store 中按当前聊天访问去重，显式应用绕过去重并取消旧的排队申请；`chatScopeRename.ts` 通过注册表 `scopeRenameHandler` 通知改名身份，改名不算切换聊天。
- 配置校验失败时，`useChatScopedDomain` 保留 `configError` 与
  `rawConfig`，阻止自动持久化默认值，并提供重新读取和明确重置；工作台等业务 store 直接委托并暴露该共享恢复边界，不重复实现持久化保护。
- `useChatScopedDomain` 将连续深层修改合并 120ms 后校验并写入，聊天切换和 store 销毁前强制落盘，并通过
  `flushCurrentScope()` 供八股应用等显式正文写回立即落盘；全局 settings 保持同步写入，保证主题与布局立即可见。
- `src/apps/status-display/store.ts` 在全局设置中保存状态方案、`ownerScopeKey`/`shared` 和按聊天的启用/选中关系；`status-display` 与
  `status-display-settings`
  共享该 store，默认只显示当前聊天的私有方案及显式共用方案，不自动启用任何未绑定方案，不保存渲染结果；`schemeScope.ts` 负责可见性与旧方案拆分，迁移副本同步复制正则选用关系。展示页把监听、激活和酒馆事件产生的同轮刷新请求合并到一个微任务。

## 生成数据流

1. App 注册 `generationProvider`，每个 action 返回一个 `GenerationAdapter`。
2. UI 页面收集 config、来源楼层、引用、生成默认值和 text provider，调用 `generateContent()`
   或相关 preview/capture 方法。
3. `generationService` 校验当前查看作用域必须是酒馆当前聊天。
4. `adapter.configSchema` 校验 config。
5. `buildSourceSelection()` 读取可见聊天楼层，生成来源 selection。
6. `adapter.buildRequest()` 生成 App 上下文、任务、提示词、类型提示词、用户要求和输出格式。
7. `usePromptStore()` 套用任务模板；任务、类型提示词和插件预设 prompt 都使用当前聊天解析后的 `generationAliases` 替换
   `<user>`、`<char>`、`{{user}}`、`{{char}}`。
8. 根据设置选择酒馆通道或外部 OpenAI-compatible API；可选插件预设会构建 ordered prompts。
9. 统一处理 generation id、abort controller、流式输出、RPM 限速、重试和生成事件识别。
10. `generationService` 临时注册 `phoneUserInput`、动作变量和 `src/util/pluginMacros.ts`
    的插件私有随机宏；任务结束统一注销。
11. 输出先规范化，再按设置分离思维链；reasoning 写入生成记录前自动清除固定 OpenAI 流式响应外壳，正文和 original
    output 保持原样。
12. `adapter.parse()` 解析结构化结果；失败则创建 failed draft。
13. resultMode 为 `save` 时调用 `adapter.save()`；保存失败且 adapter 要求保留时也进入 failed draft。
14. 成功结果保存 hidden generation record、replay snapshot、source selection、raw output semantics。

## 八股写回数据流

1. `src/components/BaguScanPanel.vue` 生成正文修改稿，并把目标 id、版本 id 和修改稿交给所属 App。
2. 插件内容 App 更新当前条目或指定版本，调用所属聊天作用域 store 的 `flushCurrentScope()`，再返回实际目标正文。
3. 阅读聊天通过酒馆接口写回原始楼层并重新读取该楼层；共享面板仅在回读正文与修改稿一致时提示成功，失败时保留修改稿。

`src/store/generationTasks.ts` 持久化任务运行记录；`GenerationTaskCenter.vue`
固定显示当前聊天任务并支持触摸、滚轮和鼠标拖动横向浏览。批量清理删除当前聊天的全部终态通知记录，业务保存内容、`src/store/previewDrafts.ts`
中的预览和各 App 失败草稿不受影响。任务元数据连续修改合并 120ms 写入，流式原文每 1.5 秒写入一次；任务暂停、中断、终止或 store 销毁前强制提交尚在节流中的最后原文；首页活动页只观察任务状态和终态时间，不随每个流式 token 深度刷新。

## 备份、恢复与迁移

- `src/util/backup.ts`：完整备份、当前聊天备份、导入计划、导入执行、生成内容清空。
- `src/type/backup.ts`：备份 schema。完整备份 v1 是设置与域，v2 加插件预设，v3 加首页图标，v4 加聊天楼层备份与关联世界书；当前聊天备份是独立
  `backupKind: current-chat`。
- `src/apps/builtinBackup.ts`：核心内容域和生成任务/预览草稿/称呼替换的备份域工厂。
- `PhoneBackupDomain`：每个域声明 key、scope、category、schemaVersion、schema、export/import、migrate 和 rehydrate。
- 完整导入通过 `executeBackupImportTransaction()`
  同步 settings、domains 和 rehydrate；插件预设、首页图标、聊天楼层备份和世界书由 `executeBackupResourceTransaction()`
  协调替换与回滚。
- `src/util/contentTransfer.ts`：按备份域导出/导入内容，支持 copy/merge/replace，并按 chat/global scope 处理。
- `src/util/itemTransfer.ts` 与
  `src/item-transfer/providers.ts`：单条内容迁移，支持 copy/replace、schema 版本、预览冲突和失败回滚。
- `src/util/chatFloorBackup.ts`：用 IndexedDB 保存当前聊天楼层备份，支持单份导出、删除、身份校验、恢复到当前聊天，以及完整备份资源替换；整库替换先校验全部记录，再在单个
  `readwrite` 事务中清空和写入；消息事件合并 2 秒并在浏览器空闲期捕获，不重复监听渲染完成事件。
- `src/util/idleTask.ts`：统一调度和取消空闲任务；支持 `requestIdleCallback` 时使用空闲回调，否则回退到零延迟定时任务。
- `src/store/fileRepository.ts`：插件文件仓库自动快照与恢复，属于本地版本保护流；首次自动快照延后 60 秒，之后每 5 分钟在页面可见且浏览器空闲时执行，并与楼层备份共用空闲调度器。

## 共享能力聚合

- 收藏：各 App 的 `favoriteProvider` 汇入 `getRegisteredPhoneFavoriteItems()`，由 Favorites App 展示。
- 引用：各 App 的 `referenceProvider` 汇入引用树；若没有显式 content source，可从引用树展平成内容转换来源。
- 统计：各 App 的 `contentStatsProvider` 汇入统计 store。
- 内容转换：`contentSourceProvider` 提供来源，`contentReceiver` 接收转换结果。
- 恢复项：`generationRecoveryProvider` 提供失败草稿等待处理项，首页活动页聚合展示。
- 提示词：普通、特殊、任务模板和类型提示词由注册表聚合给提示词系统。

## 当前专项流程

- 预设：`src/apps/preset-manager/` 管理酒馆/插件预设、预设内部 `baibaiToolkit.presetPromptGroups`
  条目分组及默认折叠的预设共享阅读规则，目录将当前酒馆预设置顶；数组来源的插件预设没有分组时保持数组导出，存在分组时导出完整对象以保留
  `extensions`；`src/store/presetCatalogGroups.ts`
  单独保存目录分组与预设分配，并在 App 会话内按预设保留详情展开和滚动状态；`src/apps/preset-link/`
  保存聊天 scope 绑定并在聊天切换时应用酒馆预设。
  `nativeGroups.ts` 在插件生命周期内安装 `nativeToggle.ts` 的原生点击接入，`PresetNativeGrouping.vue` 配置原生联动和冲突保留项；分组仍以 `promptGroups.ts` 为权威。`preset-link/promptSwitches.ts` 扩展完整单选组恢复快照，store 在手动操作前记录新增受影响条目。
- 批量目录：`BulkSelectionBar.vue`、`BulkSelectionCheckbox.vue` 和 `useBulkSelection.ts`
  提供共享选择状态，业务 App 仍用各自 store 执行实际级联删除。
- 世界书：`src/apps/worldbook-link/`
  读取和编辑真实世界书，现代接口与旧格式接口都写回名称、正文、激活策略和插入位置；`src/store/worldbookCatalogGroups.ts`
  在插件设置中保存世界书和书内条目的两级显示分组，改名、复制、删除时同步目录元数据；目录管理支持批量复制为 Theater 类型提示词，副本编辑保留源配置；`src/apps/world-slots/`
  管理当前聊天槽位并同步固定世界书；自动同步合并 250ms，同步结果与现有条目一致时不保存世界书、不刷新目录。
- 正则：`src/apps/regex-display/store.ts` 保存分组、全局执行顺序、规则和各消费目标的绑定；`RegexDisplayApp.vue`
  只提供分组目录、触摸/鼠标拖拽和弹窗编辑预览。Reader、Preset Manager、Status Display
  Settings 等消费界面直接读写各自绑定。
- 工作台：`src/apps/workbench/store.ts` 通过 `useChatScopedDomain`
  按聊天保存完整工作流、启用状态、checkpoint、待执行快照、日志和插入草稿；首次读取旧全局格式时直接清空旧工作台数据及关联生成任务。`WorkbenchCopyModal.vue`
  读取其他已保存 scope 的工作流并批量复制，副本停用且清除聊天专属目标与人物字段。`runner.ts`
  监听生成与聊天事件；聊天切换采用“等待宿主加载 → 核对切换序号 → 切换工作台 scope
  → 同步当前聊天基线 → 检查到期工作流”的流程。
- 外部资料：`src/apps/profiles/externalBridge.ts` 从 `AutoCardUpdaterAPI` 读取真实表结构；`externalCrud.ts`
  按表键和行号直接增删改，`ProfilesApp.vue`
  按真实列展示横向或竖向资料卡片和详情，显示偏好由全局 settings 持久化。`profileReferences.ts`、`ExternalProfileReferencePicker.vue`
  和 `externalReferenceCatalog.ts` 以 `sheetKey + rowIndex`
  传递引用；`generation.ts`、内容转换、卡片写作和工作台在各自写入界面选择目标表与真实列名。系统不存在资料映射 store 或中间行模型，时间确认只维护插件内人物与日历。
- 关系网：`src/apps/relationship/store.ts`
  使用独立聊天作用域字段保存人物与单向关系；旧关系字段由启动清理统一删除；`MermaidRelationshipGraph.vue`
  把当前人物和关系生成 `flowchart LR`，由 Mermaid 自动计算布局。该流程不读取资料表、不保存节点坐标。
- 备份查重：`src/apps/recovery/model.ts` 生成完全相同、严格续长和 90% 相似分组，`store.ts`
  在删除前重新下载复核，`RecoveryMaintenanceFlow.vue` 管理选择和确认。
- 前端网页：`src/util/theaterFrontend.ts`
  清理 HTML、保留完整页面或片段中的 head/style，并构造 iframe 文档；`FrontendFrame.vue`
  根据子文档回报高度调整容器。小剧场 HTML 使用 `flush-content`，网页内容边缘不再注入共享 16px 内边距。
- 状态栏：`src/apps/status-display/StatusDisplayApp.vue`
  是纯展示入口，读取当前聊天绑定并在聊天事件后刷新；`StatusDisplaySettingsApp.vue` 由
  `src/apps/status-display-settings/index.ts`
  注册为独立设置 App，负责方案绑定、增删改复制、正则配置、MVU 编辑预览和备份。正则链为“可见 AI 原文倒序扫描 → 方案提取规则 → 方案显示规则 →
  trusted iframe”；MVU 链为“`Mvu.getMvuData()` → `stat_data` → `{{mvu:路径}}` 模板替换 → `FrontendFrame`
  的专用 status 模式”。手动 MVU 网页不注入 CSP/sandbox、不删除网页节点，支持内嵌 data 模块；其他网页的 safe/trusted 行为不变。
- `src/util/statusFrameRuntime.ts`：复用 MVU resolver 与酒馆事件 API，向状态 iframe 提供 ST、当前楼层、最新楼层、初始化和事件桥接；当前楼层由 App 的 `statusContext` 传入，切换聊天/楼层重新挂载，设置预览使用 latest。事件订阅由 frame 实例持有并在销毁时解除，不更改父页面接口或用户脚本的显式 latest。
- 中文转换：`src/util/chineseConversion.ts` 动态加载与酒馆助手繁简脚本相同的转换核心，详情壳统一提供转换操作。
- 插件宏：`src/apps/macro-builder/` 生成参数化宏；`src/util/pluginMacros.ts`
  保留普通 Unicode 文本，仅转义宏参数分隔符和换行，用 `URLSearchParams`
  解析；身份分配按 placement 输出“候选 身份”或“身份 候选”，不添加冒号；`generationService` 只在手机生成期间注册。
- 助手脚本：`src/apps/script-manager/` 读取三类 TavernHelper 脚本树，`model.ts`
  将每个作用域组织为真实文件夹与“未分组”目录；`api.ts` 通过 ScriptTree
  API 新建、重命名、移动和删除真实树节点。插件整包导入导出 global、preset、character 三类树；单文件夹直接读写酒馆助手原生
  `ScriptFolder` JSON，原生导入会换新 id 并以停用状态写入当前目标作用域。
- 扩展迁移：`src/apps/extension-transfer/` 调用 SillyTavern
  `/api/extensions/discover`、`/version`、`/install`、`/update`；导入清单先经 Zod 解析并进入预览，安装范围逐项选择；安装或更新全部结束后只刷新一次扩展目录，不刷新页面。备注名、安装网页和功能介绍保存在
  `sillytavern_phone_extension_metadata`。版本检查结果分为可更新、已是最新、无法检查三态，批量更新只处理可更新项，详情在弹窗中编辑。

## UI 与主题

- `src/data/appSvgIcons.ts` 保存 App 语义 SVG 路径和现有 Font Awesome 类名映射；`src/data/appIdentityImageIcons.ts` 从
  `src/assets/app-icons/<paper>/` 加载按 App id 命名的主题 PNG；`AppIcon.vue`
  统一用于首页、Dock、分组管理、主题预览和提示词 App 入口，优先级为上传图片、当前纸张主题 PNG、语义 SVG、Font
  Awesome；单个入口只创建当前纸张的一份图片或 SVG 节点。
- `src/assets/app-icons/{a4,graphite,parchment,velvet,xuan,cypress,sky,ocean,cardstock}/`
  各保存当前 48 个注册 App 的 144px 透明无损 WebP；`scripts/process-app-icon-batch.ps1`
  负责绿幕去除、裁切和尺寸归一，`scripts/generate-modern-app-icons.mjs`
  从语义 SVG 渲染 A4 现代印刷母版，`scripts/generate-theme-image-variants.ps1`
  生成石墨和其他主题派生资源后调用 `scripts/convert-app-icons-webp.py` 转为无损 WebP，`scripts/validate-app-image-icons.py` 负责完整性与像素级资源检查。
- `src/global.css` 定义全局 `pc-*`
  控件、卡片、表单、阅读、生成和详情基础样式；全部当前主题切换到对应图片，缺图时继续显示语义 SVG。
- `src/components/BookShelf.vue`
  从当前纸张选择封面材质和色板；日记、总结、番外和书信只提供语义图标，不再写死业务渐变色。
- `PhoneOverlay.vue` 的 `.pc-screen`
  统一提供普通 App 页面外边距；业务 App 根页面只负责布局，状态栏展示页通过专用零边距屏幕承载网页。
- `PhoneOverlay.vue`
  根据 settings 注入主题 CSS 变量、字体、阅读器尺寸、内置纸张纹理和 App 图标样式；整页纹理以单张图片居中覆盖，不重复铺设。
- `src/data/paperTextures.ts` 注册四组主题包的独立日夜纸纹，并保留旧版黑卡纸兼容；`src/apps/theme/themeCatalog.ts`
  独占主题预设、主题包、字体、图标、颜色和圆角静态目录。
- `src/core/appLayout.ts` 维护首页八个默认分组和聊天档案/收藏/提示词/教程/设置五项 Dock，并将旧布局一次重建为 layout
  v4；`PhoneHome.vue` 将 `folders`
  投影为可横向触摸滚动的标签，不使用分页、文件夹预览卡或独立 App 区，v4 内用户自建分组继续保留，组内顺序直接在主页拖拽，跨组调整通过多选管理弹窗完成。
- `ReaderDetailShell.vue` 固定显示详情上下文栏，`VersionNavigator.vue`
  在栏内切换版本；可拖动工具菜单使用与顶栏一致的紧凑操作高度并只承载正文操作，底部 `DetailFooter`
  负责上条/目录/下条和置顶置底。阅读聊天只在最后一楼提供酒馆原生发送入口，输入使用多行弹窗。
- `src/apps/forum/ForumReplyList.vue`
  是论坛详情与生成预览共用的扁平楼层列表，负责楼层分隔、楼主筛选和现有父回复楼层提示；`ForumThreadDetailPage.vue` 与
  `ForumPreviewPage.vue` 不再各自维护回复卡片。论坛输出格式和解析仍由 `builtinPrompts.ts`、`core/forumGeneration.ts` 与
  `util/generation.ts` 负责，当前未随 UI 调整。
- `src/apps/settings/SettingsApp.vue`
  使用两行可见标签页装配更新、界面、阅读、生成、API 设置、数据和高级面板；默认更新，明确入口及返回使用路由中的 tab。`SettingsGenerationPanel.vue`
  管理生成默认值，`SettingsConnectionPanel.vue` 管理文本通道和外部配置目录，`SettingsExternalApiPage.vue`
  负责外部 API 二级编辑；`SettingsInterfacePanel.vue`
  使用紧凑行管理窗口、图标密度和悬浮球，旧分页主页的行数/每页容量及 Dock 数量不再暴露；`SettingsDataManagementPage.vue`
  以当前聊天和全部保存作用域两列统计各 App 条目，并保留完整/当前备份操作。
- 共享组件包括
  `GenerationPanel`、`GenerationPreviewPanel`、`BatchGenerationPreviewPage`、`ReferencePicker`、`BaguScanPanel`、`ReaderDetailShell`、`BulkSelectionBar`、`DetailFooter`、`EmptyState`、`ActionMenu`
  等。

## 测试与构建

- `src/apps/resource-bundle/`：独立“组合导出”App，跨类别多选，角色卡展开选择聊天，预设自动携带附件；支持导出所选和确认后导出全部。
- `src/resource-bundle/`：预设、角色卡、聊天、世界书和全局正则的 ZIP 组合导入导出。`model.ts` 定义清单与附件关系，
  `zip.ts` 按需加载压缩库，`host.ts` 对接宿主读写，`importQueue.ts` 保留逐项结果并仅重试失败项。
  `exportSelection.ts` 组装多资源清单；`ResourceBundleDialog.vue` 提供导入预览与逐卡目标选择，复用全局控件和导航保护。
  专项单测为 `scripts/unit/resource-bundle.test.mjs`，视觉场景前缀为 `resource-bundle-`。

- `pnpm verify:static`：ESLint baseline、typecheck、unit tests、backup/config/recovery/structure contracts、style
  guard、严格 UI 复用。
- `pnpm build:check`：构建到 `tmp/build-check`，用于验证不改正式 dist。
- `pnpm verify:ui`：三尺寸交互和外观视觉检查。
- `pnpm verify:full`：静态、临时构建、三尺寸完整视觉。
- `pnpm build`：正式生成 `dist/index.js`、`dist/index.css`、按需页面 JS/CSS
  chunk 和静态资源，属于发布产物更新；`scripts/safe-push-dist.ps1` 将完整 `dist/` 加入临时发布索引。

## 当前文档归档

- 旧根层文档和执行记录已移动到 `docs/archive/2026-08-24-superseded-context/`。
- 既有 `docs/archive/` 中更早的方案和历史记录继续保留为 archive。
- archive 可以用于追溯事实来源，但后续施工不得直接执行其中的“下一步”“待办”“当前方案”等文字。
