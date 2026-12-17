# Beta 5 原生能力对照与验证边界

[安装与撤回](installation.md) · [上游证据与目标](requirements.md) · [复现方法](../tests/README.md)

**范围**：Unraid OS 7.4.1，桌面隔离验证。插件无自建写接口、不向原生文件或任务接口提交写操作。原生页负责最后确认和执行。下表的「工作区」「表单」「定位」是三种不同的交付深度，均不表示 NAS 验收通过。

- 工作区：File Station 直接完成该部分交互；目录、权限与位置来自同源 WebGUI，非硬编码示例。
- 表单：File Station 只预填已经重新核对的原生表单。仍需在原生标签页手动核对并提交。不会自动开始、入队或确认。
- 定位：带至真实目录或选区；后续操作使用系统原生界面。**不能把定位或保留退路当作工作区原生等价。**
- 证据中的英文名均为 [浏览器测试](../tests/browser.py) 的用例方法，另见 [模型断言](../tests/model.cjs) 和 [宿主夹具](../tests/host.py)。

| 编号 | Beta 5 交付与验证 | 保留边界 |
| --- | --- | --- |
| F01 | 工作区：7.4.1 PageBuilder 生成「工具 → File Station」入口，原生菜单保留。见 smoke、host。 | 不是替换每个 Browse 链接；宿主其他来源与 Done 返回由原生保留。 |
| F02 | 工作区：从当前 Unraid 用户共享状态与 `/mnt/user` 实际目录交集生成侧栏和主页；没有 `/mnt` 聚合浏览。见 scope_ui、read_views、scope_tests。 | 其他挂载、启动盘和未登记/不可验证目录不开放。 |
| F03 | 工作区：只识别配置、系统 LOCATION 属性及已挂载池都匹配的独占共享，保留 `/mnt/user` 逻辑路径。见 location、scope_tests。 | 未测试 FUSE、Mover、分配策略；独占路径不准备写入。 |
| F04 | 工作区：面包屑、完整路径、历史、刷新、手输地址；见 read_views、files。 | 仅提供可手动复制文本，不开终端。 |
| F05 | 工作区：排序、文件夹优先、名称、大小、类型、时间、位置、所有者、权限、计数；见 read_views、responsive。 | 原生原始时间显示；不同语言、时区待实机核对。 |
| F06 | 工作区：相对时间、类型、扩展名、日期、大小、名称通配符；见 read_views、model。 | 本页偏好；不是原生任意复杂表达式。 |
| F07 | 工作区：正常/失效链接可见，目标不开放，普通链接不可进入、预览或准备写操作。见 location。 | 不模拟挂载别名；未证明解决所有并发变化。 |
| F08 | 工作区：多位置告警、设备名、锁定和解锁状态；没有设备文件路径或跳转。见 location。 | 来自原生 LOCATION，不将上游的配置回退当成底层对象身份证明。 |
| F09 | 工作区：多选、全选本页、右键、单选限制、键盘和取消；见 read_views、guard_sessions。 | 只准备至多 10 项，避免原生窗口截断来源。 |
| F10 | 工作区筛当前层；递归搜索表单：选定目录或当前目录和名称模式。见 delegation。 | 结果、重新搜索、进度与停止在原生。 |
| F11 | 工作区：显式计算并解析原生统计。见 files（计算响应为合成）。 | 未运行阵列上的 rsync、ZFS 或真实空间统计，不把逻辑合计当物理占用。 |
| F12 | 表单：新建文件夹及名称校验、同名拒绝。见 delegation、protection。 | 新建与最终冲突处理在原生。 |
| F13 | 表单：F2，单项、同级、名称和范围确认。见 delegation、model。 | 不保证最终提交前没有并发改名。 |
| F14 | 表单：复制、剪贴板、拖放、目标、完整来源、防覆盖核对。见 delegation、extra_checks。 | 稀疏、入队、提交均在原生；发现同名停止，不支持合并或保留两者。 |
| F15 | 表单：批量移动、剪切、Shift 拖放、目标变更后重新确认。见 delegation、extra_checks、protection。 | 不做复制后删源；跨盘、部分完成及错误恢复待实测。 |
| F16 | 工作区：目标输入、目录选择、收藏选择。原生表单 `fileTree` 由系统提供。 | 原生常用目的地与选项不复制到工作区；仅向已有目录准备搬运。 |
| F17 | 工作区：整批同目录、已挂载、用户/物理层级互斥、源与子目录拒绝。见 model、protection。 | 身份不能确定即禁用，不承诺检测任意硬链接、挂载别名。 |
| F18 | 定位：先显示永久删除风险和全部路径，勾选确认后只定位选区。见 delegation、guard_sessions。 | 不打开或提交删除，不参与 ZFS 清理；拒删、数据集与恢复属实机单独阻断项。 |
| F19 | 工作区：Beta 4 不提供物理盘定位和单盘操作；设备名称、状态和重名提醒仅供参考。见 location。 | 若确实需要管理单盘，请从原生工具独立操作。 |
| F20 | 表单：只列原生用户名和组映射，明确选取且核实原生选项，需确认递归范围。见 delegation。 | 不创建账户；实际递归、特殊账户、ACL 未实测。 |
| F21 | 表单：三类访问权限无默认、完整填写、核对后在原生显示。见 delegation。 | 最终 ugo+X、符号链接、ACL 与错误处理由原生负责。 |
| F22 | 定位到目标目录，用户在原生页选择上传。见 delegation。 | 没有工作区上传器。分片、网络失败、停止、重名和清理由原生处理，未实传。 |
| F23 | 工作区：普通单文件与 ZIP 下载，检查静态路由、长度和同源。见 files。 | 不生成压缩包；受保护或不可验证的 URL 停止。 |
| F24 | 工作区：限大小的常见栅格图片 Blob 预览。PDF 只定位。见 files、delegation。 | 不用 iframe、SVG 或活动网页预览；浏览器解码能力因环境而异。 |
| F25 | 工作区：小型 UTF-8 文本只读预览、放大与取消。编辑只定位。见 files、delegation。 | 原生是否支持该扩展名以其编辑器配置为准，不代替用户保存。 |
| F26 | 工作区：活动记录和等待队列只显示属于已识别用户共享的条目；交接保护仍检查全部任务。见 protection、two_tabs。 | 不按位置 ID 启停或移除，不承诺任务 ID 稳定或无人值守。 |
| F27 | 工作区：可收起快照、状态未知提示；不把空列表当执行成功。见 protection。 | 速度、进度、错误、停止与部分完成由原生页提供。 |
| F28 | 两个 File Station 页及刷新读取合成队列，未启动文件订阅者或改动队列。见 two_tabs。 | 未测真实 Nchan、所有标签关闭、原生多标签推进、断连重建；保持执行页打开。 |
| F29 | 工作区：手动刷新及从已交接的新标签页返回时重新读取，发生变化即清掉失效选区。见 protection。 | 不接管系统通知，不依赖额外的文件任务推送；需要时手动刷新。 |
| F30 | 工作区：版本、会话、403、错误页、残缺目录、任务异常、锁盘、原生会话变化均拒绝不可靠动作。见 guard_sessions、extra_checks。 | 尚未验证真实登录、反代、固件变体、浏览器扩展及 NAS 权限。 |

## 安全与交接

- 只请求同源，复用 WebGUI 会话及原生 CSRF。范围检查器只响应通过原生 CSRF 的 POST，返回共享名和目录少量属性或拒绝结果，不读文件内容，不提供写入接口。Control 模式仅用 read、jobs、calc、edit；其中 edit 是原生读文本分支，非 save。
- 浏览器先限定 `/mnt/user` 路径。范围检查器重新读取 Unraid 共享状态，检查每级目录的类型、真实路径及挂载表；普通符号链接、额外挂载及不存在或不一致的路径拒绝。递归交接也排除可见的子级额外挂载。独占共享只读并验证配置、设备及原生系统 LOCATION。此检查不是对管理会话或并发的挂载、重命名和硬链接的隔离沙箱，不改变系统管理权限。
- 目录响应仅在离线模板内提取已识别字段，不能执行响应脚本或点击处理器。显示的文件、账户、任务文本均按数据处理。
- 交接前和新标签页就绪后分别重读、核对。身份依据包括完整路径、类型、所有者、权限、大小、修改时间及 LOCATION，不依赖行号。遇到已有原生任务、用户提前操作、选区变化或表单结构不明即停止。元数据不是唯一 inode、文件锁或事务，仍须最终人工核对。
- 交接开始前弹窗失败、会话中断或无法确认结果时，需取消并刷新；不自动重放。拒绝或取消不触发任何源删除或数据集清理。
- 当前只验证插件不主动推进队列；Unraid 自带的 BrowseButton 在存在活动文件任务时可能自行订阅和处理完成通知。这不是 File Station 控制的调度器。

## 7.4.1 源码依据

基线 [unraid/webgui 6ed0562](https://github.com/unraid/webgui/tree/6ed056248a1ffa5d99f1bf4339aab43d50bddd68)。原型矩阵的历史近似快照不作为本次固件兼容性证据。

- [页面注册与状态](https://github.com/unraid/webgui/blob/6ed056248a1ffa5d99f1bf4339aab43d50bddd68/emhttp/plugins/dynamix/template.php) · [原生目录和位置](https://github.com/unraid/webgui/blob/6ed056248a1ffa5d99f1bf4339aab43d50bddd68/emhttp/plugins/dynamix/include/Browse.php) · [原生表单](https://github.com/unraid/webgui/blob/6ed056248a1ffa5d99f1bf4339aab43d50bddd68/emhttp/plugins/dynamix/Browse.page#L1002-L1289)
- [CSRF 验证](https://github.com/unraid/webgui/blob/6ed056248a1ffa5d99f1bf4339aab43d50bddd68/emhttp/plugins/dynamix/include/local_prepend.php) · [Control 读写分支](https://github.com/unraid/webgui/blob/6ed056248a1ffa5d99f1bf4339aab43d50bddd68/emhttp/plugins/dynamix/include/Control.php) · [原生文件队列推进](https://github.com/unraid/webgui/blob/6ed056248a1ffa5d99f1bf4339aab43d50bddd68/emhttp/plugins/dynamix/BrowseButton.page#L412-L462) · [原生文件执行器](https://github.com/unraid/webgui/blob/6ed056248a1ffa5d99f1bf4339aab43d50bddd68/emhttp/plugins/dynamix/nchan/file_manager)

## Beta 5 安装验证

单一标准名覆盖、已知双登记合并、连续两个测试后继版本、拒绝外来改动和回退由 tests/upgrade_matrix.py 运行真实 7.4.1 管理器核验。原生安装表单验证见 tests/install_form.py。文件区界面和原生操作边界不变。
