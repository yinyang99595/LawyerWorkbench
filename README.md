# 个人律师工作台

面向单人使用的 Windows 桌面工作台。将案件、客户、文书、证据、任务和日历放在同一个本地工作区。数据保存在本机，不自动上传，也不建立账户。

当前版本：**0.3.0**

## 下载

[前往 GitHub Releases 下载最新安装包](https://github.com/yinyang99595/LawyerWorkbench/releases/latest)

在 Assets 下选择 Windows x64 的 `LawyerWorkbench-Setup-版本号.exe`，核对同名 SHA-256 校验文件。Source code 为开发者使用的源代码。

升级前请在设置中创建本地备份，保存好备份文件，退出工作台后覆盖安装。普通备份未经加密。若工作区定位异常，请停止初始化并核对原位置。

## 0.3.0 更新要点

- 多厂商 AI：设置页统一管理 DeepSeek、OpenAI、Anthropic Claude、Google Gemini、通义千问、Kimi、智谱 GLM；各厂商独立保存地址、模型与加密 Key，旧 DeepSeek Key 升级后继续有效。
- AI 小助理与案件摘要：流式回答上滚不抢阅读位置；收起抽屉后顶栏可看生成状态，后台完成提示不遮挡控件；引用 `[S1]` 与摘要“来源 n”可在悬停或聚焦时预览本次发送的来源摘录；摘要重开保留滚动位置。
- 搜索与表格：约 200ms 防抖，旧结果保留到新结果返回；键盘选中项可被读屏识别；案件表格支持 Shift 连选与半选表头。
- 任务与界面：连续完成保留最近 5 条撤销，悬停 / 聚焦 / 后台暂停倒计时；5 类瞬态菜单使用克制雾面，支持高对比、减少透明度与减少动效回退；AI 抽屉轻入、主题切换默认从点击位置水墨扩散（可在设置切换为图标轻过渡），无文字图标按钮约 0.5 秒悬停或聚焦时显示说明标签。

## 软件更新

从 0.1.2 起，进入「设置 → 软件更新」可手动检查更新，也可以开启启动提醒。默认关闭联网检查。仅查询 GitHub 的公开版本信息，下载和安装由用户自行完成。

## 开发

使用 Windows x64、Node.js 和 npm。在独立测试环境中执行以下命令。

```powershell
npm.cmd ci
npm.cmd run typecheck
npm.cmd run lint
npm.cmd test -- --maxWorkers=3 --minWorkers=1
npm.cmd run build
npm.cmd run dist:win
```

安装包输出到源码目录的同级 LawyerWorkbench-Releases 目录。已有同名版本时停止，以免覆盖交付物。
