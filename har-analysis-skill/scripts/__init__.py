"""
HAR分析Skill集
所有智能分析Skill的入口
"""
from .har_analysis_skill import (
    analyze_har_comprehensive,
    detect_error_requests,
    extract_api_document,
    analyze_performance,
    generate_openapi_spec
)

# 导出所有Skill
__all__ = [
    "analyze_har_comprehensive",
    "detect_error_requests",
    "extract_api_document",
    "analyze_performance",
    "generate_openapi_spec"
]

# Skill元信息
SKILLS_METADATA = [
    {
        "name": "智能分析HAR文件",
        "description": "对HAR文件进行全面智能分析，包括错误检测、性能分析、API提取、敏感信息检查，生成结构化报告",
        "author": "HAR分析器团队",
        "version": "1.0.0",
        "tags": ["HAR", "API分析", "性能分析", "安全检测"]
    },
    {
        "name": "检测HAR中的错误请求",
        "description": "自动检测HAR文件中所有4xx和5xx错误请求，提取错误信息和原因",
        "author": "HAR分析器团队",
        "version": "1.0.0",
        "tags": ["HAR", "错误检测", "调试"]
    },
    {
        "name": "提取HAR中的API接口文档",
        "description": "自动提取HAR文件中的后端API接口，生成结构化的接口文档，包含请求示例、参数、响应示例",
        "author": "HAR分析器团队",
        "version": "1.0.0",
        "tags": ["HAR", "API文档", "逆向工程"]
    },
    {
        "name": "分析HAR的性能问题",
        "description": "智能分析HAR文件中的性能瓶颈，找出慢请求、大文件、性能优化点，给出优化建议",
        "author": "HAR分析器团队",
        "version": "1.0.0",
        "tags": ["HAR", "性能分析", "优化"]
    },
    {
        "name": "生成OpenAPI 3.0接口文档",
        "description": "根据HAR文件自动生成符合OpenAPI 3.0规范的接口文档，支持YAML和JSON格式，可直接导入Swagger、Postman等工具",
        "author": "HAR分析器团队",
        "version": "1.0.0",
        "tags": ["HAR", "OpenAPI", "API文档", "Swagger"]
    }
]
