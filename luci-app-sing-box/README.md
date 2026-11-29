## 需求

```text
现在先不写代码或创建项目，请检查需求是否缺少必须确认的内容，如果有，先询问我，一次只能问一个；如果没有，请用普通人的语言复述需求，并整理第一版应该完成和暂时不做的内容，等待我确认
```

## 设计文档

```text
整理一份产品设计文档，不用太详细，把整体方向和主要功能梳理出来，放在 docs 文件夹里面
```

## 技术方案

```text
现在写一份技术方案，放在 docs 文件夹里面
```

## 编写代码

```
查看 docs 目录下的 2 个文档，分别是产品设计和对应的技术方案，根据文档要求实现产品
```

## 实现

第一版已按 `docs/product-design.md` 与 `docs/technical-design.md` 实现，包结构如下：

```text
.
├── Makefile                                  # LuCI 应用打包（luci.mk）
├── htdocs/luci-static/resources/
│   ├── sing-box/helpers.js                    # 纯函数（状态映射 / dirty / 错误分级）
│   └── view/sing-box/
│       └── overview.js                        # 唯一页面：状态 + 配置
├── root/usr/share/
│   ├── luci/menu.d/luci-app-sing-box.json     # 菜单
│   ├── rpcd/acl.d/luci-app-sing-box.json      # ubus 授权（仅 luci.sing-box）
│   ├── rpcd/ucode/luci.sing-box               # rpcd 插件（注入真实依赖）
│   └── ucode/luci_app_sing_box.uc             # 后端核心逻辑（可单测）
└── tests/                                     # 测试
```

### 测试

```sh
UCODE_BIN=/path/to/ucode ./tests/run.sh
```

覆盖：ucode 语法检查、后端单元测试（校验失败不落盘、备份与原子写、
恢复备份不重启、运行失败 FATAL 探测、错误分类）、前端 helpers 单测、
JS 语法检查、菜单/ACL/后端方法一致性检查。
