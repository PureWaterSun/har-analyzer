# HAR分析智能Skill使用说明

## 介绍
本Skill集提供了智能化的HAR文件分析能力，可被Agent直接调用，自动完成HAR文件的各种分析任务，无需用户手动操作。

## 可用Skill列表

### 1. 📊 智能分析HAR文件
**功能**: 对HAR文件进行一键式全面智能分析，生成完整的分析报告
**包含内容**:
- 错误请求分析（4xx/5xx）
- 性能瓶颈分析（慢请求检测）
- API接口自动提取
- 敏感信息泄露检测
- 整体统计和优化建议

**调用示例**:
```
请帮我分析这个HAR文件：D:/logs/test.har
帮我检查这个HAR文件有没有问题
```

### 2. 🚨 检测HAR中的错误请求
**功能**: 专门检测所有4xx和5xx错误请求，自动提取错误信息和原因
**适用场景**: 排查接口报错、调试问题、服务器错误分析

**调用示例**:
```
帮我看看这个HAR里有哪些错误请求
找出所有返回500的接口
```

### 3. 📋 提取HAR中的API接口文档
**功能**: 自动提取所有后端API接口，生成结构化的接口文档
**包含内容**:
- 接口URL、支持的方法
- 查询参数示例
- 请求体示例
- 响应示例
- 支持的返回类型和状态码

**调用示例**:
```
帮我把这个HAR里的API接口都提取出来
生成接口文档
```

### 4. ⚡ 分析HAR的性能问题
**功能**: 智能分析性能瓶颈，给出优化建议
**包含内容**:
- 响应时间分布统计
- 慢请求分析（可自定义阈值）
- 大文件资源分析
- 整体性能指标（平均响应时间、P95等）
- 针对性的性能优化建议

**调用示例**:
```
帮我分析下这个HAR的性能问题
看看哪些请求比较慢
给出性能优化建议
```

## 安装和注册

### 方法1: 注册到FastMCP服务
在`har_analyzer_mcp.py`中导入并注册Skill：
```python
from skills import *

# 注册所有Skill
mcp.register_skill(analyze_har_comprehensive)
mcp.register_skill(detect_error_requests)
mcp.register_skill(extract_api_document)
mcp.register_skill(analyze_performance)
```

重启MCP服务后，这些智能Skill就会出现在Claude的可用工具列表中。

### 方法2: 单独使用Skill
```python
from skills.har_analysis_skill import analyze_har_comprehensive

# 直接调用Skill
report = analyze_har_comprehensive("sample.har")
print(report)
```

## 调用权限
所有Skill均只会读取本地HAR文件，不会修改任何文件，也不会上传任何数据到外部服务器，完全本地运行，保障数据安全。

## 使用示例

### 完整工作流程
1. 用户提供HAR文件路径：`我有一个HAR文件，路径是D:/test/network.har，帮我分析一下`
2. Agent自动调用`智能分析HAR文件`Skill
3. Skill返回完整的分析报告，Agent将报告整理后展示给用户
4. 用户可以进一步提问：`帮我看看这些错误怎么解决`、`提取所有API文档`等，Agent会自动调用对应的Skill

### 输出示例
```
# 📊 HAR文件智能分析报告
**文件路径**: sample.har
**总请求数**: 4
**总传输大小**: 12.34 KB
**平均响应时间**: 321.45ms

## 🚨 错误请求分析
共发现1个错误请求:
• [1] POST https://example.com/api/login
  状态: 401 Unauthorized
  错误信息: Invalid credentials
  时间: 2025-08-27 10:21:31

## 🔒 敏感信息检测
共发现1个潜在敏感信息泄露风险:
• 风险等级: 高 | 位置: 请求体 | 请求索引: 1
  请求体包含敏感关键词 'password'

## 💡 建议
- 优先修复登录接口401错误，检查认证逻辑
- 修复敏感信息泄露问题，避免密码明文传输
```
