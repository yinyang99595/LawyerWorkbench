# 个人律师工作台

面向单人使用的 Windows 桌面工作台。将案件、客户、文书、证据、任务和日历放在同一个本地工作区。

## 下载

[前往 GitHub Releases 下载最新安装包](https://github.com/yinyang99595/LawyerWorkbench/releases/latest)

在 Assets 下选择 Windows x64 的 `LawyerWorkbench-Setup-版本号.exe`，核对同名 SHA-256 校验文件。Source code 为开发者使用的源代码。

升级前请在设置中创建本地备份，保存好备份文件，退出工作台后覆盖安装。普通备份未经加密。若工作区定位异常，请停止初始化并核对原位置。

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

