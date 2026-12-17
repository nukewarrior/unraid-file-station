# Beta 5 验证

仅在独立 Linux 桌面/容器运行。**不能在 NAS 或生产 WebGUI 根目录运行。** PHP CLI（SimpleXML、mbstring、DOM 等）、Python 3、Node.js、Python Playwright 和 Chromium 属于开发依赖，用户安装单文件插件时不需要。

设置 UFS_WEBGUI 指向官方 unraid/webgui 的固定提交 6ed056248a1ffa5d99f1bf4339aab43d50bddd68 的干净检出；PHP、CHROMIUM 分别可指向两个可执行程序。对历史版本，在完整的本项目开发分支克隆中自动用历史提交重建原始 PLG 并核对已交付的 SHA-256；也可通过 UFS_BETA1_PLG、UFS_BETA2_PLG、UFS_BETA3_PLG、UFS_BETA4_PLG 显式提供原版文件（尤其是浅克隆时）。

    python3 scripts/build.py
    python3 tests/package.py
    node tests/model.cjs
    python3 tests/host.py
    python3 tests/install_form.py
    python3 tests/browser.py

- 构建校验：确定性输出、XML、版本限制、内嵌资源和 SHA-256；安装/卸载 shell、PHP 与 JS 语法和项目读请求范围。
- 官方管理器隔离夹具只重映射 OS 路径，使用各历史原版包内真实资源；为映射后的测试 PLG 重新计算校验。测试 Beta 1–4 分别直升、原版双登记和单编号登记收敛为唯一标准名、测试后继版本连续升级、模拟重启、拒绝重复/降级、归档回退；对篡改包、不明登记、损坏资源、待下次开机包及迁移中途失败验证不误删旧状态。
- 浏览器运行官方安装表单，未勾强制，转交被捕获的准确标准名命令给隔离管理器；原生安装进度/告警 UI 由桩代替。另验证实际页面、原生表单、六种视口、只读和权限边界；不向 NAS 发请求、不操作真实文件。
- 历史包 SHA-256 和对应资源散列保存在 scripts/upgrade-history.json。发布下一版时追加刚交付的前一版本的真实包/资源校验，不用通配符或版本字符串代替。版本字符串必须按宿主 strcmp 单调递增。测试的未来版本只在临时目录生成，不是额外的安装包。

未验证：真实 NAS 文件系统、启动介质故障、掉电、现有非标准变体、真实账户和并发安装。用户操作应始终在同一时间仅安装一个版本，不使用 Force，不手工改动开机登记。
