# 拾念 SHINIAN

拾念是轻量的 Windows 本地图文笔记应用。支持富文本、图片粘贴与拖放、中文检索、标签收藏和悬浮小窗。应用离线运行，笔记保存在本机。

![拾念桌面界面（合成测试资料）](v3-delivery/layout/screenshots/after-standard-1920.png)

## 运行

需要 Windows 64 位、Node.js 24 和 npm。从仓库根目录运行：

```powershell
npm ci
npm start
```

运行 `npm run package:all` 会在 `release` 下生成标准版与悬浮版的便携目录，完整保留目录即可启动其中的 `拾念.exe`。打包后可运行 `npm run check`，测试使用隔离的资料库。

## V3.0.0

- SQLite 草稿恢复、版本冲突另存与保存失败重试。
- 本机日备份、图文校验以及合并恢复。
- 更快的中文搜索与长图文加载。
- 小窗快捷记录，保存后快速隐藏。

详见 [使用说明](使用说明.md)、[审计与更新记录](v3-delivery/审计与更新日志.md)、[验收报告](v3-delivery/验收报告.md) 和 [技术架构](ARCHITECTURE.md)。仓库截图均来自合成测试资料。项目暂未附带开源许可证。第三方图标许可见 [Lucide 许可](ui/LUCIDE-LICENSE.txt)。
