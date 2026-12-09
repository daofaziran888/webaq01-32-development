# 环境监测记录

登记流域监测点位与水质分析数据，管理样品流转与超标报警，生成监测月报。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台
│   ├── src/views/PatrolHandoverPanel.vue  巡查页的现场交接包面板（按需加载）
│   ├── src/domain/           每个模块独立数据计算与状态逻辑
│   ├── src/domain/patrol-handover.ts  现场交接包：下载、签收、迟到补录、复查完成
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   ├── src/router/           极简按路径切换（不引入 vue-router）
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理）
├── .gitignore
└── docker-compose.yml
```

## 启动

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5173/`，dev server 不会自动打开浏览器，需要自己访问。

生产构建：

```bash
cd frontend
npm run build
```

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 监测站点 | `station` | 监测站点 | 站点编号、所属流域、监测类型 |
| 水质记录 | `water` | 水质记录 | 采样点位、溶解氧值、浊度读数 |
| 噪声监测 | `noise` | 噪声监测 | 监测点位、分贝读数、监测时段 |
| 气体分析 | `air` | 气体分析 | 监测点位、二氧化硫、氮氧化物 |
| 土壤检测 | `soil` | 土壤检测 | 采样编号、有机质、重金属 |
| 巡查路径 | `patrol` | 巡查路径 | 起点编号、终点编号、路径长度、交接状态 |
| 监测设备 | `device` | 监测设备 | 设备编号、校准日期、下次维护 |
| 分析报告 | `lab` | 分析报告 | 样本编号、检测指标、分析方法 |
| 现场照片 | `photo` | 现场照片 | 拍摄对象、拍摄时段、照片序号 |
| 流量测定 | `flow` | 流量测定 | 断面编号、流速读数、过流面积 |
| 浮游生物 | `plankton` | 浮游生物 | 采样编号、优势种群、密度计数 |
| 底泥记录 | `sediment` | 底泥记录 | 断面编号、泥层厚度、有机质值 |
| 超标报警 | `alert` | 超标报警 | 监测项目、超标倍数、通知对象 |
| 样品流转 | `transfer` | 样品流转 | 样品编号、接收单位、送样日期 |
| 标样核查 | `calibration` | 标样核查 | 标样编号、标样浓度、核查结果 |
| 监测月报 | `monthly` | 监测月报 | 统计月份、流域名称、达标率 |
| 班次交班 | `handover` | 班次交班 | 交班人员、接班人员、待办事项 |
| 数据审核 | `audit` | 数据审核 | 审核编号、审核结论、审核日期 |

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `enviro-monitor-desk:entries` 这一项，或调用 `resetModule(模块)`。

## 现场交接包

巡查路径列表里的「现场交接包」按钮会打开一个面板，用于把本次巡查已测到的水质结果
交给下一班复查：

- 「下载现场交接包」生成 `patrol-handover-<巡查号>.csv`。文件带本次巡查号、起终点、
  每条已测水质的实际登记编号（如 `WATE-0001`）与点位、复查状态；未测点位标成
  「未测待补测」，空值或写着「未测」的记录不会算作已测。
- 「按包签收接办」以原包为范围签收，签收结果落到 `班次交班` 待办，同时回写巡查路径的
  交接包编号、交接状态、复查范围与已测水质编号。
- 「领取更新后的交接包」在旧包还没被领取、但已测水质已有迟到补录时使用：生成新的
  版本并把它标成已被更新，旧包凭原巡查号仍可回查。
- 「确认复查完成」只把真正测过的记录写进已完成；没测过的点位留在未完成范围，不进入
  完成记录。交班待办里已确认的责任不会因为迟到补录被撤回，也不会重复派单。

巡查号按以下顺序确定：路径记录的 `巡查号` 字段 → `登记编号`（`PATR-` 开头的除外）→
附注里的 `巡查号:` → 起终点拼接（`B-51` 至 `B-53` 得到 `B-51-B-53`）。点位范围会把
`B-51`—`B-53` 展开成 `B-51`、`B-52`、`B-53`。

交接包快照存放在 `enviro-monitor-desk:entries` 里的 `patrolHandoverPackages` 集合，
与其它模块共用同一份 localStorage。

### 首屏传输量

巡查列表页的脚本预算不超过 47500 B。当前实现用 Chromium 打开 `/patrol` 时脚本
传输量约 38.6 KB（构建产物经 gzip 压缩后的 `app` 分包 + 预加载辅助分包），主要做法：

- 各模块领域逻辑、交接包面板、跨模块副作用都按需动态加载，不进首屏分包；
- 不用 `vue-router`，`src/router/index.ts` 只按 `location.pathname` 切换概览与模块页；
- 构建目标为现行 Chromium，不做旧语法降级、不注入 modulepreload polyfill。
