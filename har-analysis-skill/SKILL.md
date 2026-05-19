# HAR Analysis Skill

智能HAR文件分析工具集，支持接口提取、错误检测、性能分析、OpenAPI文档自动生成。

## 功能列表
| Skill名称 | 功能描述 |
|-----------|----------|
| 智能分析HAR文件 | 一键式全面HAR分析，生成包含错误、性能、API、安全风险的完整报告 |
| 检测HAR中的错误请求 | 自动检测4xx/5xx错误请求，提取错误信息和原因 |
| 提取HAR中的API接口文档 | 自动提取API接口，生成结构化接口文档 |
| 分析HAR的性能问题 | 智能性能瓶颈分析，给出优化建议 |
| 生成OpenAPI 3.0接口文档 | 自动生成符合OpenAPI 3.0规范的接口文档，支持YAML/JSON格式 |

## 依赖要求
- Python >= 3.10
- 必选：`fastmcp >= 0.6.0`, `pydantic >= 2.0.0`
- 可选：`pyyaml >= 6.0`（用于生成YAML格式OpenAPI文档）

## 使用方式

### 🚀 方式1：命令行CLI使用（无任何依赖，开箱即用）
```bash
# 1. 全面分析HAR文件（两种写法都支持）
python scripts/har_analysis_skill.py analyze path/to/your/file.har
# 或者简写（默认执行analyze命令）
python scripts/har_analysis_skill.py path/to/your/file.har

# 2. 仅检测错误请求
python scripts/har_analysis_skill.py detect-errors path/to/your/file.har

# 3. 提取API接口文档
python scripts/har_analysis_skill.py extract-api path/to/your/file.har
# 包含静态资源
python scripts/har_analysis_skill.py extract-api path/to/your/file.har --include-static

# 4. 性能分析
python scripts/har_analysis_skill.py analyze-perf path/to/your/file.har
# 自定义慢请求阈值（比如超过3秒算慢请求）
python scripts/har_analysis_skill.py analyze-perf path/to/your/file.har --slow-threshold 3000

# 5. 生成OpenAPI 3.0文档
# 生成YAML格式输出到控制台
python scripts/har_analysis_skill.py generate-openapi path/to/your/file.har
# 生成JSON格式保存到文件
python scripts/har_analysis_skill.py generate-openapi path/to/your/file.har --format json --output ./openapi.json
# 自定义服务地址
python scripts/har_analysis_skill.py generate-openapi path/to/your/file.har --server-url https://api.example.com
```

### 🐍 方式2：作为Python库使用
```python
# 导入功能
from har_analysis_skill import (
    analyze_har_comprehensive,
    detect_error_requests,
    extract_api_document,
    analyze_performance,
    generate_openapi_spec
)

# 调用分析
report = analyze_har_comprehensive("path/to/your/file.har")
print(report)

# 生成OpenAPI文档
openapi = generate_openapi_spec("path/to/your/file.har", output_format="json")
print(openapi)
```

### 🤖 方式3：作为MCP Skill使用
1. 安装完整依赖：
```bash
pip install ".[full]"
```

2. 在MCP配置中添加：
```json
{
  "name": "har-analysis-skill",
  "command": "python",
  "args": ["scripts/har_analysis_skill.py"],
  "cwd": "path/to/har-analysis-skill"
}
```

重启MCP服务后，即可在支持MCP的IDE/AI助理中使用自然语言调用：
- "帮我分析这个HAR文件有什么问题"
- "提取这个HAR里的所有API接口"
- "生成OpenAPI文档"

## 工具参数说明

| 工具名称 | 参数 | 是否必填 | 说明 |
|---------|------|----------|------|
| 智能分析HAR文件 | `file_path` | ✅ 是 | HAR文件本地路径 |
| 检测HAR中的错误请求 | `file_path` | ✅ 是 | HAR文件本地路径 |
| 提取HAR中的API接口文档 | `file_path` | ✅ 是 | HAR文件本地路径 |
| | `include_static` | ❌ 否 | 是否包含静态资源（图片、CSS、JS等），默认false |
| 分析HAR的性能问题 | `file_path` | ✅ 是 | HAR文件本地路径 |
| | `slow_threshold` | ❌ 否 | 慢请求阈值，单位毫秒，默认1000ms |
| 生成OpenAPI 3.0接口文档 | `file_path` | ✅ 是 | HAR文件本地路径 |
| | `output_format` | ❌ 否 | 输出格式，可选`yaml`/`json`，默认`yaml` |
| | `output_path` | ❌ 否 | 输出文件保存路径，不指定则直接返回内容 |
| | `server_url` | ❌ 否 | API服务地址，默认自动从请求中提取 |
| | `include_static` | ❌ 否 | 是否包含静态资源，默认false |

## 输出格式
所有分析结果均为结构化Markdown格式，可直接展示给用户。

## Windows系统注意事项
- 如果控制台输出乱码或报错`gbk codec can't encode character`，请先执行：
  ```bash
  set PYTHONUTF8=1
  ```
- 或者使用PowerShell 7+，默认已支持UTF-8编码