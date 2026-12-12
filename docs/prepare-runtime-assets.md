# 运行时资产说明

本文档说明 SafetyRAISE 在首次联调或部署前需要准备的模型、服务、权重和知识库文件，并给出默认值、放置位置和配置入口。

## 配置入口

正式报告运行还需准备外部业务 manifest、已有费用账本及角色合同、只读知识资产、
可写运行数据目录，以及绑定代码/策略/端点/知识摘要的只读发布批准和验收证据。
manifest 不包含新预算授权；迁移时不得丢弃旧请求或未知预留。费用 SQLite 放本地磁盘，
不能借用 SSHFS 运行目录。详见 `docs/deployment.md`，这些要求不表示已完成部署。

正式覆盖文件 `deployment/docker/docker-compose.harness.yml` 将外部
`runtime-manifest.json` 只读挂载到 `/run/safetyraise/harness/runtime-manifest.json`。
独立release目录须包含与实际构建一致的 `generator.md`、`reviewer.md`、
`build_manifest.json`、`approved_release_bindings.json` 和 `approved_evaluations/`；
不能只挂载批准JSON而遗漏其证据或模板。费用账本在应用所在主机的本地持久盘，容器路径为
`/var/lib/safetyraise/ledger/money.sqlite3`，manifest中的路径必须相同。
完整workflow配置另行只读挂载，包含显式开关及实际资源探针路径。

知识内容摘要覆盖实际选用的文件。原检索器启用 `prefer_enhanced_rules` 且增强规则文件
存在时，批准与完整性检查必须使用增强规则，不能对基础规则算摘要后悄悄读取另一份文件。
工具保留来源机关、日期等已有元数据、原始片段哈希和存在的相邻块编号；缺失信息保持未知。
规则摘录仅为检索线索，不等于完整法条，网页导航也不是法律依据。

运行时资产相关配置主要集中在以下位置：

1. [`.env.example`](../.env.example)
2. [`backend/config/workflow.yaml`](../backend/config/workflow.yaml)
3. [`backend/config/workflow.server.yaml`](../backend/config/workflow.server.yaml)

推荐使用方式：

1. 本地联调时，复制 `.env.example` 为 `.env` 或直接在终端设置环境变量
2. 使用旧双机 Compose 模板时，可将 `.env.example` 复制为 `.env.server` 并逐项替换；同机生产编排依照[部署说明](deployment.md)准备受限私有配置
3. 仅在需要修改默认结构时再调整 `workflow.yaml` 或 `workflow.server.yaml`

## 默认模型与服务

### 专家模型

用途：生成专家指导意见，作为报告链路的前置分析节点。

服务器配置示例（`EXPERT_LOCAL_BASE_URL` 没有可用默认值，必须替换为你自己的端点）：

```text
EXPERT_LOCAL_PROVIDER=openai_compatible
EXPERT_LOCAL_MODEL=suyuan37/SafetyRAISE-TS-Qwen3
EXPERT_LOCAL_BASE_URL=https://<EXPERT_ENDPOINT>/v1
EXPERT_LOCAL_API_KEY_ENV=MODAL_EXPERT_PROXY_TOKEN
```

可以用 `deployment/modal/qwen3_expert.py` 把模型部署到自己的 Modal 账户（步骤见[部署说明](deployment.md#专家模型modal)），
也可以接入 vLLM 等 OpenAI 兼容服务。

本地开发若使用 LM Studio，可把 provider、base URL 和凭据变量覆盖为本地端点；
这不是服务器默认路径。

模型仓库：

<https://huggingface.co/suyuan37/SafetyRAISE-TS-Qwen3>

接口要求：

```text
POST /v1/chat/completions
```

说明：

1. 程序里填写的是推理服务实际加载后的模型名
2. 不是直接请求 Hugging Face 页面
3. 可以由 LM Studio、vLLM、Ollama 兼容服务或其他 OpenAI 兼容服务承载
4. 仓库提供 [`deployment/modal/qwen3_expert.py`](../deployment/modal/qwen3_expert.py) 作为按需推理部署入口；GPU、上下文和并发参数以该脚本及目标环境核验为准
5. 专家请求不发送输出 token 上限；模型自身的 generation config 决定生成行为，程序只在取得结果后清理可识别的独立思维字段
6. 该端点是系统级隐藏能力，普通用户和管理员都不能通过模型配置界面替换

### YOLO 检测模型

用途：视频链路中的目标检测与轨迹提取。

默认值：

```text
YOLO_MODEL_PATH=models/yolo11n.pt
```

权重来源：

1. Ultralytics YOLO11 文档：<https://docs.ultralytics.com/models/yolo11/>
2. 权重下载：<https://github.com/ultralytics/assets/releases/download/v8.4.0/yolo11n.pt>

默认放置位置：

```text
models/yolo11n.pt
```

### Embedding 模型

用途：将查询和知识片段转为向量，供 `hybrid_local` 检索使用。

默认值：

```text
RETRIEVAL_EMBEDDING_MODEL=qwen/qwen3-embedding-8b
RETRIEVAL_EMBEDDING_BASE_URL=https://openrouter.ai/api/v1
```

推荐模型来源：

<https://huggingface.co/Qwen/Qwen3-Embedding-0.6B>

接口要求：

```text
POST /v1/embeddings
```

说明：

1. 程序请求的是一个 OpenAI 兼容 embeddings 服务
2. 仅下载模型文件还不够，必须把模型挂成服务
3. 如果更换 embedding 模型，需要同步重建 dense 索引

### Reranker 模型

用途：对召回的知识片段重新排序。

默认值：

```text
RETRIEVAL_RERANKER_MODEL=Alibaba-NLP/gte-multilingual-reranker-base
RETRIEVAL_RERANKER_BASE_URL=http://127.0.0.1:8081
```

推荐模型来源：

<https://huggingface.co/Alibaba-NLP/gte-multilingual-reranker-base>

接口要求：

```text
GET /health
POST /rerank
```

说明：

1. reranker 默认关闭，服务器 Compose 不内置 reranker 服务
2. 只有显式启用 reranker 时，才需要自行部署一个兼容 `/health` 和 `/rerank` 的服务

### 视觉模型

用途：根据图片和关键帧生成事故信息草稿。

默认配置位于：

1. [`backend/config/workflow.yaml`](../backend/config/workflow.yaml) `models.accident_vision`
2. [`backend/config/workflow.server.yaml`](../backend/config/workflow.server.yaml) `models.accident_vision`

默认形态：远端 OpenAI 兼容视觉 API。

### 报告生成模型

用途：生成最终事故分析报告正文。

默认配置位于：

1. [`backend/config/workflow.yaml`](../backend/config/workflow.yaml) `models.report_external`
2. [`backend/config/workflow.server.yaml`](../backend/config/workflow.server.yaml) `models.report_external`

默认形态：远端 OpenAI 兼容 API。

报告端点已收敛为**单一端点**（档位机制下线）：

| 默认端点名 | 默认模型 | 主要配置位置 |
| --- | --- | --- |
| `openrouter_primary` | `tencent/hy4-preview` | `models.report_external.endpoints[openrouter_primary]` |

程序约束：

1. `report_external.endpoints` 至少保留一个端点，系统取 `priority` 最高者为系统默认报告端点
2. 不再有 `selector_label` 与 `max/pro/lite` 档位
3. 视觉 / 嵌入 / 报告模型按「每用户能力配置」解析（前端「模型接入设置」填 `url + key + model`，视觉 / 报告可另选推理等级）

替换报告供应商：直接改该端点的 `name`、`url`、`model`、`api_key_env` 或 `connection` 即可。

## 需要准备的文件和服务

### 必需项

首次跑通主链路，至少需要准备：

1. 一个可用的专家模型服务
2. 视觉模型 API
3. 至少一个可用的报告模型端点
4. 非空的基础知识库三件套；公开结构模板不提供知识正文

### 视频链路额外项

启用视频链路还需要：

1. `ffmpeg`
2. `ffprobe`
3. `models/yolo11n.pt`

### `hybrid_local` 额外项

启用默认的 `hybrid_local` 检索还需要：

1. Embedding 服务
2. Dense 索引三件套
3. 仅在显式启用 reranker 时准备 Reranker 服务

## 知识库文件

### `local_jsonl` 与 `hybrid_local`

`local_jsonl`：

1. 只依赖本地 JSON/JSONL 文件
2. 可以先跑通最基础的检索链路
3. 不要求 Embedding 服务和 Dense 索引

`hybrid_local`：

1. 在 `local_jsonl` 基础上增加向量召回，并默认通过 RRF 融合稀疏与 dense 结果
2. 需要 Embedding 服务和 Dense 索引文件；Reranker 服务仅在显式启用时需要
3. 是仓库默认检索模式

首次联调如果还没有 Embedding 或 Dense 索引，可以先把：

```yaml
retrieval:
  provider: "local_jsonl"
```

写到本地配置里，等基础知识库验证通过后再切回 `hybrid_local`。

### 基础知识库三件套

默认路径：

```text
kbase/data/manifest.json
kbase/data/kbase_chunks.jsonl
kbase/data/liability_rules.jsonl
```

仓库结构模板（无正文，不能作为实际检索或报告材料）：

1. [`examples/kbase/minimal/data/manifest.json`](../examples/kbase/minimal/data/manifest.json)
2. [`examples/kbase/minimal/data/kbase_chunks.jsonl`](../examples/kbase/minimal/data/kbase_chunks.jsonl)
3. [`examples/kbase/minimal/data/liability_rules.jsonl`](../examples/kbase/minimal/data/liability_rules.jsonl)
4. [`examples/kbase/minimal/data/search_index.json`](../examples/kbase/minimal/data/search_index.json)

文件职责：

1. `manifest.json`：记录知识库版本、生成时间和来源信息
2. `kbase_chunks.jsonl`：案例片段、法条摘要、标准条文等通用知识块
3. `liability_rules.jsonl`：责任划分规则

### Dense 索引三件套

默认路径：

```text
kbase/data/dense_manifest.json
kbase/data/dense_records.jsonl
kbase/data/dense_vectors.f16.npy
```

文件职责：

1. `dense_manifest.json`：记录 embedding 模型版本和索引元数据
2. `dense_records.jsonl`：参与向量召回的记录
3. `dense_vectors.f16.npy`：与 `dense_records.jsonl` 一一对应的向量矩阵

要求：

1. `dense_records.jsonl` 的记录顺序必须和 `dense_vectors.f16.npy` 的向量行顺序一致
2. 更换 embedding 模型后必须重建这三份文件
3. 当前仓库已提供构建脚本：

```text
backend/app/tools/build_dense_index.py
```

最小用法示例：

```bash
python backend/app/tools/build_dense_index.py \
  --manifest kbase/data/manifest.json \
  --chunks kbase/data/kbase_chunks.jsonl \
  --rules kbase/data/liability_rules.jsonl \
  --output-dir /tmp/safetyraise-dense \
  --embedding-base-url https://<MODEL_API_HOST>/v1 \
  --embedding-model qwen/qwen3-embedding-8b \
  --api-key-env OPENROUTER_API_KEY
```

说明：

1. 脚本会输出 `dense_manifest.json`、`dense_records.jsonl`、`dense_vectors.f16.npy`
2. 记录会自动附带 `record_type` 和稳定 `id`
3. 向量会在写盘前做单位归一化，和当前 `DenseIndexStore` 的余弦检索实现保持一致
4. 命令要求输入是开发者自行准备的非空、合法知识资产，不要对公开空模板生成索引

## 知识库内容格式

### `manifest.json`

要求：合法 JSON 对象。

建议字段：

1. `generated_at`
2. `catalog_meta.catalog_version`
3. `sources`

### `kbase_chunks.jsonl`

要求：UTF-8 编码，一行一个 JSON 对象。

建议字段：

1. `chunk_id`
2. `source_id`
3. `title`
4. `content`
5. `category`
6. `tags`
7. `url`

### `liability_rules.jsonl`

要求：UTF-8 编码，一行一个 JSON 对象。

建议字段：

1. `rule_id`
2. `source_id`
3. `title`
4. `content`
5. `rule_type`
6. `scenarios`
7. `liability_subjects`
8. `authority`

### 检索真正会用到的字段

当前代码会直接利用以下字段参与检索和排序：

1. `content`
2. `title`
3. `category`
4. `rule_type`
5. `tags`
6. `scenarios`
7. `liability_subjects`
8. `chunk_id` / `rule_id` / `source_id`

知识库构建目录的治理流程还会给片段写入 `effect_level`、`usage_note`、`jurisdiction`、`effective_date`、`latest_revision`、`validity_note`、`published_date`、`supersedes`。这些字段不参与排序，稀疏与稠密命中都会原样带入报告提示词，供模型判断效力层级、适用地域和版本；缺少时检索照常工作。

## 首次联调顺序

推荐顺序如下：

1. 安装 Python、Node.js、ffmpeg、ffprobe
2. 下载 `yolo11n.pt` 到 `models/`
3. 准备专家模型服务，确认 `/v1/chat/completions` 可用
4. 准备非空知识库三件套
5. 本地先切到 `local_jsonl`
6. 跑通 `/api/v1/health`
7. 检查 `/api/v1/ready`
8. 接入视觉模型和报告模型 API
9. 准备 Embedding 服务和 Dense 索引
10. 仅在显式启用 reranker 时准备 Reranker 服务（默认关闭，首次联调可跳过）
11. 切回 `hybrid_local`

## 常见改动位置

### 本地联调常改

1. `EXPERT_LOCAL_MODEL`
2. `EXPERT_LOCAL_BASE_URL`
3. `RETRIEVAL_EMBEDDING_BASE_URL`
4. `RETRIEVAL_EMBEDDING_MODEL`
5. `RETRIEVAL_RERANKER_BASE_URL`
6. `RETRIEVAL_RERANKER_MODEL`
7. `YOLO_MODEL_PATH`
8. `KBASE_*`
9. `KBASE_DENSE_*`

### 服务器部署常改

1. `.env.server`
2. `backend/config/workflow.server.yaml`
3. 按目标拓扑选择 [`deployment/docker`](../deployment/docker) 中的发布入口；同机部署步骤见 [部署说明](deployment.md)
4. `deployment/docker/docker-compose.harness.yml`，仅在正式批准、账本及外部配置就绪后显式叠加

## 开源仓库包含与不包含的内容

开源仓库包含：

1. 默认配置
2. 读取逻辑
3. 空内容的知识库结构模板（不包含可引用材料）
4. 部署骨架

开源仓库不包含：

1. 私有知识库内容
2. YOLO 权重文件
3. Embedding 模型权重
4. Reranker 模型权重
5. 真实 API Key

## 索引一致性检查

搜索索引构建和在线稀疏检索共用 `app/core/query_tokens.py` 的 Python 分词规则。原生批量分词的返回行数或结构异常时，索引构建会记录警告并使用 Python 重新处理整批输入。两个索引构建工具共用 `app/tools/index_files.py`，独立复制脚本时须一并保留该模块。
