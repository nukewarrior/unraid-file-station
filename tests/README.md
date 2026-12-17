# 在普通 Linux 电脑上验证

**不要在 NAS 上运行这些测试，也不要指定真实 WebGUI 安装目录。** 例子要求 Python 3.9+、Node.js 20+、PHP CLI（启用 zlib、mbstring、SimpleXML 及标准 PHP 扩展）、GNU coreutils/findutils、Python Playwright 与 Chromium。它们是开发工具，不是插件运行依赖。不要以 root 运行，不要用 Python 的 `-O` 关闭断言。

## 可复现命令

先准备好受信任的 [unraid/webgui 固定提交](https://github.com/unraid/webgui/tree/6ed056248a1ffa5d99f1bf4339aab43d50bddd68) 的干净源码目录（包含 `emhttp/`），不需要任何 NAS 配置。进入本项目源码根目录：

```sh
export UFS_WEBGUI=/absolute/path/to/clean-webgui-7.4.1
export PHP=/absolute/path/to/php
export CHROMIUM=/absolute/path/to/chromium
# 若不是从完整 ZIP 解压，给宿主测试提供原始 Beta 1 PLG：
export UFS_BETA1_PLG=/absolute/path/to/beta1/unraid-file-station.plg
python3 scripts/build.py
python3 tests/package.py
node tests/model.cjs
python3 tests/host.py
python3 tests/browser.py
```

可选：将 `UFS_SCREENSHOTS` 设为一个空白、可写的临时输出目录，只会保存合成数据的截图，不会写入分发包。若 PHP 或 Chromium 在 PATH，可略去相应的环境变量。

## 这一版实际运行的范围

- `package.py`：用标准库独立构建两次，逐字节比较，验证 PLG 的入口、版本、内嵌资源顺序和 SHA-256，检查安装/移除脚本、PHP 及打包后完整 JS 的语法与请求模式。
- `model.cjs`：136 项模型及适配器断言，覆盖路径单段、范围、Unicode、同名、来源、拒绝危险组合、选区、上限、权限、只读的网络边界；不发真实网络请求。
- `host.py`：将 7.4.1 插件管理器的 OS 路径重映射到独立临时目录；系统日志和计划任务刷新不执行。相同 JS、CSS、页面、范围检查器和 README 在 PLG 内联安装，验证版本拦截、碰撞、损坏内容、SHA-256、重复拒绝、模拟开机重装、保留无关文件及清洁卸载。还验证从原 Beta 1 直接升级，发现损坏或改动会保留 Beta 1，卸载后可原包回退再升级。实际运行上游 PageBuilder、Browse.php、Control.php 的 read/jobs/edit 和 WebGUI 原生 POST CSRF 逻辑。范围检查测试覆盖注册清单、正常共享、普通和独占链接、模拟嵌套挂载、无效认证和停阵列。
- `browser.py`：通过 Chromium 从「工具」进入实际打包页面；使用上游主题样式、脚本、原生选择和表单，覆盖导航、多选、通配符、预览和下载、设备信息只显示、非共享路径拒绝、移除无效收藏、深链接、动态共享清单、锁盘、刷新、拖放、冲突、权限、双标签页、会话中断及脱敏导出。主流程在 1440 × 960；另看 1024 × 768、820 × 980、390 × 844、360 × 740、320 × 640。验证 7 类原生表单、4 类仅定位、1 次原生会话改变时拒绝；浏览器文件及队列写请求为 0。
- 本轮参考环境：PHP 8.4、Node.js 24、Chromium 156。原生菜单、表单和安装管理器能在夹具中配合，不等同于 NAS 安装、真实登录、真实权限或文件操作已通过。

## 隔离方式和未验证项

- 只用临时目录中的合成文件、虚拟挂载及账户。真实文件状态、认证、WebGUI 顶栏、物理盘、FUSE 位置属性、Linux 挂载表（测试用合成内容）、真实 Nchan 推送、树接口和占用统计结果均由夹具替代或隔离。未运行上游文件执行器。
- 浏览器请求被桌面端测试拦截，唯一例外是只提供两个固定测试下载内容的临时回环地址。它只在自动化测试期间绑定 127.0.0.1 随机端口，退出即关闭。测试代码不会打进 PLG。
- 双页测试只验证插件没有启动自己的订阅者、未改动已存在的排队项；并未验证原生多标签在真实任务完成时只推进一次，也未验证全关、断线、磁盘异常或部分完成。
- 不把桌面临时环境称为真实 Unraid。下一步由用户在授权的空白测试共享按 [安装指南](../docs/installation.md) 验收，写入必须另行决定范围。
