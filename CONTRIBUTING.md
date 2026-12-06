# 开发与验证

构建 XPI 需要 Node.js 20 或更新版本和 pnpm 10.33.0。单元测试使用 Python 3.12。真实翻译测试还需要 Zotero 和已登录的 Codex CLI。

```sh
corepack pnpm@10.33.0 install --frozen-lockfile
npm run build
npm test
```

构建会打包前端与 Python 工作程序，并执行 TypeScript 类型检查。输出位于 `dist/zotero-codex-translate.xpi`。`npm test` 检查布局顺序、输出模式、传给 CLI 的参数、模型错误和任务恢复。

## 代码入口

- `addon/content/preferences.xhtml`、`src/modules/model-controls.ts` 和 `src/modules/translate/confirm-dialog.ts` 管理设置页、模型选择和批量确认。
- `src/modules/translate/task.ts`、`persistence.ts` 和 `task-manager.ts` 管理队列、恢复和任务窗口。
- `src/modules/translate/local-worker.ts` 在当前 Zotero 配置目录准备工作程序，按参数数组启动 uv 或指定 Python，并读取任务进度。
- `addon/content/worker.py` 使用 BabelDOC 的翻译接口调用 `codex exec`。学术文本从标准输入传递。模型、推理强度和速度分别传入 `--model`、`model_reasoning_effort` 和 `service_tier`。「跟随本机 Codex」会省略对应参数。每个任务保存确认时选择的值。
- `src/modules/translate/translate.ts` 导入 PDF，追踪结果附件，并在中断恢复时识别已经导入的版本。

任务临时数据存放在当前 Zotero 配置目录的 `codexpdf/jobs/<任务 ID>/`。工作程序写入原子状态文件，并用操作系统文件锁防止两个进程重复处理同一任务。成功导入后删除临时输出 PDF。任务诊断保留配置快照、状态和错误信息。

## Zotero 实装测试

在 Windows 上，下面的命令会创建项目内的独立测试配置与文献库，安装当前 XPI，使用实际模型翻译自制 PDF，然后检查两个结果附件及阅读器。模型参数应替换为该 Codex 账户可用的 ID。`--restart` 会让测试实例退出并重新打开，检查任务 ID 和附件数量。这个测试使用所选模型的额度。

```powershell
python -X utf8 tests/zotero_smoke.py 'C:/Program Files/Zotero/zotero.exe' --model gpt-6.2-sol --effort low --service-tier fast --restart
```

用 `--runtime` 可指定 uv 或已安装 BabelDOC 0.8.1 的 Python。运行记录在 `.test-work/zotero-*/profile/smoke.json`。日常开发也可按 `.env.example` 设置开发专用的 Zotero 路径与数据目录，使用 `npm start`。

## 实测结果

Windows 上已用 Zotero 10.0.10 和 Codex CLI 0.166.0 实测安装、设置、确认、双附件回写、阅读器打开，以及退出后恢复同一个任务。另以一篇公开双栏论文的首页核对了四种对照顺序。左右并排时，原始的 612 × 792 点页面扩为 1224 × 792 点。逐页交替时得到两页 612 × 792 点的 PDF。在四种输出中，以 72 dpi 渲染的原文部分均与输入首页逐像素一致。

## 分发

从同一个版本提交构建 XPI、更新清单和对应源码。使用 `v<版本>` 标签发布。安装包的「关于」按钮通过这个标签指向其源码。运行下列命令可创建完整源码包，脚本会检查打入插件的 MIT 工具库源码是否与锁定版本相符。

```sh
npm run build
python scripts/package_source.py
```

源码包的 `vendor/` 中有工具库的原始源码及许可证，插件的构建补丁在 `zotero-plugin.config.ts` 中。已有上游源码 ZIP 时可传入 `--toolkit-zip <文件>`。在同一个 GitHub Release 上传 `dist/` 下的 XPI、`update.json` 和 `corresponding-source-<版本>.zip`。Zotero 会从本项目最新正式 Release 读取更新清单并校验 XPI 的 SHA-512。[项目署名与改动](addon/content/NOTICE.txt) · [Zotero 插件开发文档](https://www.zotero.org/support/dev/zotero_7_for_developers)
