"""
HAR分析智能Skill集
提供智能化的HAR文件解析和分析能力，可被Agent直接调用
"""
import sys
import os
import argparse
from typing import List, Dict, Optional, Callable

# 全局修复Windows控制台GBK编码问题（导入时就生效，不管是CLI还是作为库使用）
if sys.platform == 'win32':
    import io
    try:
        # 修复标准输出编码
        if hasattr(sys.stdout, 'buffer'):
            sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
        # 修复标准错误编码
        if hasattr(sys.stderr, 'buffer'):
            sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding='utf-8', errors='replace')
    except Exception:
        # 如果重定向失败（比如输出被IDE捕获、不是真实控制台），忽略错误，不影响功能
        pass

# 尝试导入fastmcp，可选依赖
try:
    from fastmcp import skill
    HAS_MCP = True
except ImportError:
    HAS_MCP = False
    # 提供空的装饰器实现，使代码在没有MCP时也能运行
    def skill(**kwargs):
        def decorator(func: Callable) -> Callable:
            return func
        return decorator

from har_parser import HARParser, RequestSummary

# 存储已加载的解析器实例
_parser_cache: Dict[str, HARParser] = {}

def _get_parser(file_path: str) -> HARParser:
    """获取解析器实例，带缓存"""
    if file_path not in _parser_cache:
        parser = HARParser(file_path)
        _parser_cache[file_path] = parser
    return _parser_cache[file_path]

def format_bytes(bytes_num: int) -> str:
    """格式化字节大小"""
    if bytes_num == 0:
        return "0 B"
    k = 1024
    sizes = ['B', 'KB', 'MB', 'GB']
    i = 0
    size = float(bytes_num)
    while size >= k and i < len(sizes) - 1:
        size /= k
        i += 1
    return f"{round(size, 2)} {sizes[i]}"

@skill(
    name="智能分析HAR文件",
    description="自动对HAR文件进行全面分析，包括错误检测、性能分析、API提取、敏感信息检查",
    parameters={
        "file_path": {
            "type": "string",
            "description": "HAR文件的本地路径",
            "required": True
        }
    }
)
def analyze_har_comprehensive(file_path: str) -> str:
    """
    智能全面分析HAR文件，返回结构化的分析报告
    """
    try:
        # 加载或从缓存获取解析器
        if file_path not in _parser_cache:
            parser = HARParser(file_path)
            _parser_cache[file_path] = parser
        else:
            parser = _parser_cache[file_path]
        
        total_requests = parser.get_total_requests()
        
        # 1. 错误请求分析
        error_requests = parser.get_request_list(status_categories=["4xx", "5xx"])
        error_analysis = []
        for req in error_requests:
            error_analysis.append(
                f"• [{req.index}] {req.method} {req.url}\n"
                f"  状态: {req.status_code} {req.status_text} | 时间: {req.started_time}"
            )
        
        # 2. 性能分析：找出响应时间超过1s的慢请求
        all_requests = parser.get_request_list()
        slow_requests = [req for req in all_requests if req.response_time > 1000]
        slow_analysis = []
        for req in sorted(slow_requests, key=lambda x: x.response_time, reverse=True):
            slow_analysis.append(
                f"• [{req.index}] {req.method} {req.url}\n"
                f"  响应时间: {req.response_time}ms | 大小: {format_bytes(req.response_size)}"
            )
        
        # 3. API接口提取（排除静态资源）
        static_types = ["image", "css", "js", "html"]
        api_requests = [req for req in all_requests if req.content_type not in static_types]
        
        # 按(方法, 基础URL)分组统计请求次数
        api_stats = {}
        for req in api_requests:
            base_url = req.url.split('?')[0]
            method = req.method
            key = (method, base_url)
            if key not in api_stats:
                api_stats[key] = {
                    "count": 0,
                    "method": method,
                    "url": base_url
                }
            api_stats[key]["count"] += 1
        
        # 按方法分组整理
        api_by_method = {}
        for stat in api_stats.values():
            method = stat["method"]
            if method not in api_by_method:
                api_by_method[method] = []
            api_by_method[method].append(stat)
        
        api_analysis = []
        total_unique_apis = sum(len(urls) for urls in api_by_method.values())
        for method, stats in api_by_method.items():
            api_analysis.append(f"\n🔹 {method} 接口 ({len(stats)}个):")
            # 按请求次数倒序排序
            for stat in sorted(stats, key=lambda x: x["count"], reverse=True):
                api_analysis.append(f"  • {stat['url']} (请求次数: {stat['count']})")
        
        # 4. 敏感信息检测
        sensitive_keywords = ["password", "token", "secret", "key", "auth", "credential", "pwd", "apikey"]
        # 按请求索引分组存储敏感信息
        sensitive_by_request = {}
        
        for idx, req in enumerate(all_requests):
            detail = parser.get_request_detail(idx)
            if not detail:
                continue
            
            request_findings = []
            
            # 检查URL和查询参数
            url_keywords = []
            for keyword in sensitive_keywords:
                if keyword in detail.summary.url.lower():
                    url_keywords.append(keyword)
            if url_keywords:
                request_findings.append(f"URL包含敏感关键词: {', '.join(url_keywords)}")
            
            # 检查请求头
            header_findings = []
            for h in detail.request_headers:
                header_name = h['name'].lower()
                header_value = h['value'].lower()
                for keyword in sensitive_keywords:
                    if keyword in header_name or keyword in header_value:
                        header_findings.append(f"'{h['name']}'字段")
                        break  # 同一个头只记录一次
            if header_findings:
                request_findings.append(f"请求头包含敏感信息: {', '.join(header_findings)}")
            
            # 检查请求体
            if detail.request_body:
                body_lower = detail.request_body.lower()
                body_keywords = []
                for keyword in sensitive_keywords:
                    if keyword in body_lower:
                        body_keywords.append(keyword)
                if body_keywords:
                    request_findings.append(f"请求体包含敏感关键词: {', '.join(body_keywords)}")
            
            # 检查响应头
            resp_header_findings = []
            for h in detail.response_headers:
                header_name = h['name'].lower()
                header_value = h['value'].lower()
                for keyword in sensitive_keywords:
                    if keyword in header_name or keyword in header_value:
                        resp_header_findings.append(f"'{h['name']}'字段")
                        break  # 同一个头只记录一次
            if resp_header_findings:
                request_findings.append(f"响应头包含敏感信息: {', '.join(resp_header_findings)}")
            
            # 检查响应体
            if detail.response_body:
                body_lower = detail.response_body.lower()
                resp_body_keywords = []
                for keyword in sensitive_keywords:
                    if keyword in body_lower:
                        resp_body_keywords.append(keyword)
                if resp_body_keywords:
                    request_findings.append(f"响应体包含敏感关键词: {', '.join(resp_body_keywords)}")
            
            if request_findings:
                # 判断风险等级，只要有请求头或请求体敏感信息就是高风险
                risk_level = "中"
                if any("请求头" in f or "请求体" in f for f in request_findings):
                    risk_level = "高"
                sensitive_by_request[idx] = {
                    "level": risk_level,
                    "findings": request_findings,
                    "method": req.method,
                    "url": req.url.split('?')[0]
                }
        
        # 生成输出
        sensitive_findings = []
        total_risk = len(sensitive_by_request)
        # 最多显示20个风险详情，超过的话汇总显示
        show_limit = 20
        count = 0
        
        for idx, info in sorted(sensitive_by_request.items()):
            if count >= show_limit:
                break
            findings_str = "\n  ".join(info["findings"])
            sensitive_findings.append(
                f"• 风险等级: {info['level']} | 请求索引: {idx}\n"
                f"  接口: {info['method']} {info['url']}\n"
                f"  {findings_str}"
            )
            count += 1
        
        if total_risk > show_limit:
            sensitive_findings.append(f"\n... 还有 {total_risk - show_limit} 个请求存在敏感信息风险未显示")
        
        # 统计各类敏感信息数量
        keyword_count = {}
        for info in sensitive_by_request.values():
            for finding in info["findings"]:
                for keyword in sensitive_keywords:
                    if keyword in finding:
                        keyword_count[keyword] = keyword_count.get(keyword, 0) + 1
        
        if keyword_count:
            stats_str = " | ".join([f"{k}: {v}次" for k, v in keyword_count.items()])
            sensitive_findings.append(f"\n📊 敏感信息统计: {stats_str}")
        
        # 5. 统计信息
        status_counts = {"2xx": 0, "3xx": 0, "4xx": 0, "5xx": 0}
        for req in all_requests:
            category = f"{req.status_code // 100}xx"
            if category in status_counts:
                status_counts[category] += 1
        
        total_size = sum(req.response_size for req in all_requests)
        avg_time = sum(req.response_time for req in all_requests) / total_requests if total_requests > 0 else 0
        
        # 生成报告
        report = [
            "# 📊 HAR文件智能分析报告",
            f"**文件路径**: {file_path}",
            f"**总请求数**: {total_requests}",
            f"**总传输大小**: {format_bytes(total_size)}",
            f"**平均响应时间**: {round(avg_time, 2)}ms\n",
            
            "## 🚨 错误请求分析",
            f"共发现 {len(error_requests)} 个错误请求:" if error_requests else "✅ 未发现错误请求",
            *error_analysis,
            "",
            
            "## ⚡ 性能瓶颈分析",
            f"共发现 {len(slow_requests)} 个响应时间超过1秒的慢请求:" if slow_requests else "✅ 所有请求响应时间均在1秒以内",
            *slow_analysis,
            "",
            
            "## 🔌 API接口提取",
            f"共提取到 {len(api_requests)} 个非静态资源请求接口:",
            *api_analysis,
            "",
            
            "## 🔒 敏感信息检测",
            f"共发现 {len(sensitive_findings)} 个潜在敏感信息泄露风险:" if sensitive_findings else "✅ 未检测到敏感信息泄露风险",
            *sensitive_findings,
            "",
            
            "## 📈 整体统计",
            f"- 成功请求 (2xx): {status_counts['2xx']} 个 ({round(status_counts['2xx']/total_requests*100, 1)}%)",
            f"- 重定向请求 (3xx): {status_counts['3xx']} 个 ({round(status_counts['3xx']/total_requests*100, 1)}%)",
            f"- 客户端错误 (4xx): {status_counts['4xx']} 个 ({round(status_counts['4xx']/total_requests*100, 1)}%)",
            f"- 服务器错误 (5xx): {status_counts['5xx']} 个 ({round(status_counts['5xx']/total_requests*100, 1)}%)",
            "",
            "## 💡 建议",
        ]
        
        # 生成优化建议
        suggestions = []
        if len(error_requests) > 0:
            suggestions.append("- 优先修复错误请求，特别是5xx服务器错误和4xx权限相关错误")
        if len(slow_requests) > 0:
            suggestions.append("- 对慢请求进行性能优化，考虑缓存、接口优化、CDN加速等方案")
        if len(sensitive_findings) > 0:
            suggestions.append("- 立即修复敏感信息泄露问题，避免密码、Token等信息明文传输")
        if status_counts['5xx'] > 0:
            suggestions.append("- 检查服务器日志，定位5xx错误的根因")
        
        if not suggestions:
            suggestions.append("- 整体状况良好，建议定期监控接口性能和错误率")
        
        report.extend(suggestions)
        
        return "\n".join(report)
    
    except Exception as e:
        return f"❌ 分析HAR文件失败: {str(e)}"

@skill(
    name="检测HAR中的错误请求",
    description="自动检测HAR文件中所有4xx和5xx的错误请求，分析错误原因",
    parameters={
        "file_path": {
            "type": "string",
            "description": "HAR文件的本地路径",
            "required": True
        }
    }
)
def detect_error_requests(file_path: str) -> str:
    """仅检测错误请求"""
    try:
        parser = _get_parser(file_path)
        error_requests = parser.get_request_list(status_categories=["4xx", "5xx"])
        
        if not error_requests:
            return "✅ 未发现任何4xx/5xx错误请求"
        
        result = [f"🔍 共检测到 {len(error_requests)} 个错误请求:\n"]
        
        for req in error_requests:
            detail = parser.get_request_detail(req.index)
            error_info = f"未知错误"
            
            if detail and detail.response_body:
                # 尝试提取错误信息
                if '"message"' in detail.response_body or '"msg"' in detail.response_body or '"error"' in detail.response_body:
                    try:
                        import json
                        resp_json = json.loads(detail.response_body)
                        error_info = resp_json.get('message', resp_json.get('msg', resp_json.get('error', '解析错误信息失败')))
                    except:
                        pass
            
            result.append(
                f"• [{req.index}] {req.method} {req.url}\n"
                f"  状态: {req.status_code} {req.status_text}\n"
                f"  错误信息: {error_info}\n"
                f"  时间: {req.started_time}\n"
            )
        
        return "\n".join(result)
    
    except Exception as e:
        return f"❌ 检测错误请求失败: {str(e)}"

@skill(
    name="提取HAR中的API接口文档",
    description="自动提取HAR文件中所有后端API接口，生成结构化的接口文档",
    parameters={
        "file_path": {
            "type": "string",
            "description": "HAR文件的本地路径",
            "required": True
        },
        "include_static": {
            "type": "boolean",
            "description": "是否包含静态资源（图片、CSS、JS等），默认False",
            "required": False
        }
    }
)
def extract_api_document(file_path: str, include_static: bool = False) -> str:
    """提取API接口文档"""
    try:
        parser = _get_parser(file_path)
        all_requests = parser.get_request_list()
        
        # 过滤静态资源
        if not include_static:
            static_types = ["image", "css", "js", "html"]
            all_requests = [req for req in all_requests if req.content_type not in static_types]
        
        if not all_requests:
            return "❌ 未找到任何API接口"
        
        # 按接口路径分组
        api_groups: Dict[str, List[RequestSummary]] = {}
        for req in all_requests:
            base_url = req.url.split('?')[0]
            if base_url not in api_groups:
                api_groups[base_url] = []
            api_groups[base_url].append(req)
        
        result = ["# 📋 API接口文档\n"]
        result.append(f"**文件来源**: {file_path}")
        result.append(f"**接口总数**: {len(api_groups)} 个\n")
        result.append(f"**总请求次数**: {len(all_requests)} 次\n")
        
        for url, requests in api_groups.items():
            methods = set(req.method for req in requests)
            content_types = set(req.content_type for req in requests)
            status_codes = set(req.status_code for req in requests)
            request_count = len(requests)
            
            # 取最新的请求作为示例
            latest_req = sorted(requests, key=lambda x: x.started_time, reverse=True)[0]
            detail = parser.get_request_detail(latest_req.index)
            
            result.append(f"## 🔹 {', '.join(methods)} {url}")
            result.append(f"- **请求次数**: {request_count} 次")
            result.append(f"- **支持方法**: {', '.join(methods)}")
            result.append(f"- **返回类型**: {', '.join(content_types)}")
            result.append(f"- **状态码**: {', '.join(map(str, status_codes))}")
            
            # 如果有查询参数，列出示例
            if detail and detail.query_params:
                result.append("- **查询参数示例**:")
                for q in detail.query_params:
                    result.append(f"  - `{q['name']}`: {q['value']}")
            
            # 如果有请求体，展示示例
            if detail and detail.request_body:
                result.append("- **请求体示例**:")
                result.append(f"```json\n{detail.request_body[:500]}{'...' if len(detail.request_body) > 500 else ''}\n```")
            
            # 响应示例
            if detail and detail.response_body:
                result.append("- **响应示例**:")
                result.append(f"```json\n{detail.response_body[:500]}{'...' if len(detail.response_body) > 500 else ''}\n```")
            
            result.append("")
        
        return "\n".join(result)
    
    except Exception as e:
        return f"❌ 提取API文档失败: {str(e)}"

@skill(
    name="分析HAR的性能问题",
    description="智能分析HAR文件中的性能瓶颈，找出慢请求、大文件、性能优化点",
    parameters={
        "file_path": {
            "type": "string",
            "description": "HAR文件的本地路径",
            "required": True
        },
        "slow_threshold": {
            "type": "number",
            "description": "慢请求阈值，单位毫秒，默认1000ms",
            "required": False
        }
    }
)
def analyze_performance(file_path: str, slow_threshold: float = 1000) -> str:
    """性能分析"""
    try:
        parser = _get_parser(file_path)
        all_requests = parser.get_request_list()
        
        if not all_requests:
            return "❌ 没有请求数据可供分析"
        
        # 慢请求分析
        slow_requests = [req for req in all_requests if req.response_time > slow_threshold]
        slow_requests_sorted = sorted(slow_requests, key=lambda x: x.response_time, reverse=True)
        
        # 大文件分析（超过1MB）
        large_files = [req for req in all_requests if req.response_size > 1024 * 1024]
        large_files_sorted = sorted(large_files, key=lambda x: x.response_size, reverse=True)
        
        # 时间分布统计
        time_ranges = {
            "<100ms": 0,
            "100-500ms": 0,
            "500-1000ms": 0,
            "1-3s": 0,
            ">3s": 0
        }
        
        for req in all_requests:
            if req.response_time < 100:
                time_ranges["<100ms"] += 1
            elif req.response_time < 500:
                time_ranges["100-500ms"] += 1
            elif req.response_time < 1000:
                time_ranges["500-1000ms"] += 1
            elif req.response_time < 3000:
                time_ranges["1-3s"] += 1
            else:
                time_ranges[">3s"] += 1
        
        # 生成报告
        result = ["# ⚡ HAR性能分析报告\n"]
        
        result.append("## 📊 响应时间分布")
        total = len(all_requests)
        for range_name, count in time_ranges.items():
            percentage = round(count / total * 100, 1)
            result.append(f"- {range_name}: {count} 个 ({percentage}%)")
        
        result.append(f"\n## 🐢 慢请求分析 (>{slow_threshold}ms)")
        if slow_requests_sorted:
            result.append(f"共发现 {len(slow_requests_sorted)} 个慢请求:")
            for req in slow_requests_sorted[:10]:  # 最多显示10个
                result.append(
                    f"• [{req.index}] {req.method} {req.url}\n"
                    f"  响应时间: {req.response_time}ms | 大小: {format_bytes(req.response_size)} | 状态: {req.status_code}"
                )
            if len(slow_requests_sorted) > 10:
                result.append(f"  ... 还有 {len(slow_requests_sorted) - 10} 个慢请求未显示")
        else:
            result.append("✅ 没有发现超过阈值的慢请求")
        
        result.append(f"\n## 📦 大文件分析 (>1MB)")
        if large_files_sorted:
            result.append(f"共发现 {len(large_files_sorted)} 个大于1MB的资源:")
            for req in large_files_sorted[:10]:
                result.append(
                    f"• [{req.index}] {req.method} {req.url}\n"
                    f"  大小: {format_bytes(req.response_size)} | 类型: {req.content_type} | 响应时间: {req.response_time}ms"
                )
            if len(large_files_sorted) > 10:
                result.append(f"  ... 还有 {len(large_files_sorted) - 10} 个大文件未显示")
        else:
            result.append("✅ 没有发现大于1MB的资源")
        
        # 计算整体指标
        avg_time = sum(req.response_time for req in all_requests) / len(all_requests)
        total_size = sum(req.response_size for req in all_requests)
        p95_time = sorted(req.response_time for req in all_requests)[int(len(all_requests)*0.95)]
        
        result.append("\n## 📈 整体性能指标")
        result.append(f"- 平均响应时间: {round(avg_time, 2)}ms")
        result.append(f"- P95 响应时间: {round(p95_time, 2)}ms")
        result.append(f"- 总传输大小: {format_bytes(total_size)}")
        result.append(f"- 平均请求大小: {format_bytes(int(total_size / len(all_requests)))}")
        
        # 生成优化建议
        result.append("\n## 💡 性能优化建议")
        suggestions = []
        
        if avg_time > 1000:
            suggestions.append("- 整体平均响应时间超过1秒，建议对核心接口进行性能优化")
        if p95_time > 3000:
            suggestions.append("- P95响应时间超过3秒，长尾请求严重，建议优化慢接口")
        if len(large_files_sorted) > 0:
            suggestions.append("- 存在较大的资源文件，建议开启Gzip压缩、使用CDN、优化资源大小")
        if len(slow_requests_sorted) > len(all_requests) * 0.1:
            suggestions.append("- 超过10%的请求为慢请求，建议进行全链路性能排查")
        
        # 按资源类型给出建议
        content_type_stats = {}
        for req in all_requests:
            ct = req.content_type
            content_type_stats[ct] = content_type_stats.get(ct, 0) + 1
        
        if content_type_stats.get('image', 0) > 20:
            suggestions.append("- 图片资源过多，建议进行图片压缩、使用WebP格式、懒加载")
        if content_type_stats.get('js', 0) > 10:
            suggestions.append("- JavaScript资源较多，建议进行代码分割、 Tree Shaking、合并压缩")
        
        if not suggestions:
            suggestions.append("- 整体性能表现良好，建议持续监控接口响应时间")
        
        result.extend([f"- {s}" for s in suggestions])
        
        return "\n".join(result)
    
    except Exception as e:
        return f"❌ 性能分析失败: {str(e)}"

@skill(
    name="生成OpenAPI 3.0接口文档",
    description="根据HAR文件自动生成符合OpenAPI 3.0规范的接口文档，支持YAML和JSON格式",
    parameters={
        "file_path": {
            "type": "string",
            "description": "HAR文件的本地路径",
            "required": True
        },
        "output_format": {
            "type": "string",
            "description": "输出格式，可选yaml或json，默认yaml",
            "enum": ["yaml", "json"],
            "required": False
        },
        "output_path": {
            "type": "string",
            "description": "可选，输出文件保存路径，如果不指定则直接返回内容",
            "required": False
        },
        "server_url": {
            "type": "string",
            "description": "可选，API服务地址，默认自动从请求中提取",
            "required": False
        },
        "include_static": {
            "type": "boolean",
            "description": "是否包含静态资源（图片、CSS、JS等），默认False",
            "required": False
        }
    }
)
def generate_openapi_spec(
    file_path: str,
    output_format: str = "yaml",
    output_path: Optional[str] = None,
    server_url: Optional[str] = None,
    include_static: bool = False
) -> str:
    """生成OpenAPI 3.0规范的接口文档"""
    try:
        import json
        parser = _get_parser(file_path)
        all_requests = parser.get_request_list()
        
        # 过滤静态资源
        if not include_static:
            static_types = ["image", "css", "js", "html"]
            all_requests = [req for req in all_requests if req.content_type not in static_types]
        
        if not all_requests:
            return "❌ 未找到任何API接口"
        
        # 按(path, method)分组去重
        api_groups: Dict[tuple, List[RequestSummary]] = {}
        for req in all_requests:
            # 简化路径，处理路径参数（比如/user/123转为/user/{id}）
            base_path = _normalize_path(req.url.split('?')[0])
            key = (base_path, req.method.upper())
            if key not in api_groups:
                api_groups[key] = []
            api_groups[key].append(req)
        
        # 提取服务器地址
        if not server_url:
            first_url = all_requests[0].url
            from urllib.parse import urlparse
            parsed = urlparse(first_url)
            server_url = f"{parsed.scheme}://{parsed.netloc}"
        
        # 构建OpenAPI基础结构
        openapi_spec = {
            "openapi": "3.0.3",
            "info": {
                "title": "HAR提取API接口文档",
                "description": f"从HAR文件 {os.path.basename(file_path)} 自动生成的OpenAPI 3.0接口文档",
                "version": "1.0.0"
            },
            "servers": [
                {
                    "url": server_url,
                    "description": "自动提取的API服务地址"
                }
            ],
            "paths": {},
            "components": {
                "schemas": {}
            }
        }
        
        # 处理每个接口
        for (path, method), requests in api_groups.items():
            # 取最新的请求作为示例
            latest_req = sorted(requests, key=lambda x: x.started_time, reverse=True)[0]
            detail = parser.get_request_detail(latest_req.index)
            if not detail:
                continue
            
            # 初始化路径配置
            if path not in openapi_spec["paths"]:
                openapi_spec["paths"][path] = {}
            
            method_lower = method.lower()
            path_item = {
                "summary": f"{method} {path}",
                "description": f"从HAR文件自动提取的接口，共捕获到 {len(requests)} 次请求",
                "parameters": [],
                "responses": {}
            }
            
            # 处理查询参数
            if detail.query_params:
                for q in detail.query_params:
                    param_schema = _infer_schema(q['value'])
                    path_item["parameters"].append({
                        "name": q['name'],
                        "in": "query",
                        "required": False,
                        "schema": param_schema,
                        "example": q['value']
                    })
            
            # 处理路径参数
            path_params = _extract_path_params(path)
            for param_name in path_params:
                path_item["parameters"].append({
                    "name": param_name,
                    "in": "path",
                    "required": True,
                    "schema": {
                        "type": "string"
                    },
                    "example": "123"
                })
            
            # 处理请求头
            for h in detail.request_headers:
                if h['name'].lower() in ['content-type', 'authorization', 'accept']:
                    path_item["parameters"].append({
                        "name": h['name'],
                        "in": "header",
                        "required": False,
                        "schema": {
                            "type": "string"
                        },
                        "example": h['value']
                    })
            
            # 处理请求体
            if detail.request_body:
                content_type = "application/json"
                # 查找实际的Content-Type
                for h in detail.request_headers:
                    if h['name'].lower() == 'content-type':
                        content_type = h['value'].split(';')[0].strip()
                        break
                
                request_body_schema = _infer_schema(detail.request_body)
                ref_name = f"{method_lower}_{path.replace('/', '_').replace('{', '').replace('}', '')}_request"
                openapi_spec["components"]["schemas"][ref_name] = request_body_schema
                
                path_item["requestBody"] = {
                    "content": {
                        content_type: {
                            "schema": {
                                "$ref": f"#/components/schemas/{ref_name}"
                            },
                            "example": request_body_schema.get('example', detail.request_body)
                        }
                    },
                    "required": True if method in ['POST', 'PUT', 'PATCH'] else False
                }
            
            # 处理响应
            status_codes = set(req.status_code for req in requests)
            for status_code in status_codes:
                # 找对应的响应示例
                resp_example = None
                resp_content_type = "application/json"
                for req in requests:
                    if req.status_code == status_code:
                        req_detail = parser.get_request_detail(req.index)
                        if req_detail and req_detail.response_body:
                            resp_example = req_detail.response_body
                            # 查找响应的Content-Type
                            for h in req_detail.response_headers:
                                if h['name'].lower() == 'content-type':
                                    resp_content_type = h['value'].split(';')[0].strip()
                                    break
                        break
                
                status_str = str(status_code)
                response_item = {
                    "description": _get_status_description(status_code)
                }
                
                if resp_example:
                    response_schema = _infer_schema(resp_example)
                    ref_name = f"{method_lower}_{path.replace('/', '_').replace('{', '').replace('}', '')}_response_{status_str}"
                    openapi_spec["components"]["schemas"][ref_name] = response_schema
                    
                    response_item["content"] = {
                        resp_content_type: {
                            "schema": {
                                "$ref": f"#/components/schemas/{ref_name}"
                            },
                            "example": response_schema.get('example', resp_example)
                        }
                    }
                
                path_item["responses"][status_str] = response_item
            
            openapi_spec["paths"][path][method_lower] = path_item
        
        # 清理空的components
        if not openapi_spec["components"]["schemas"]:
            del openapi_spec["components"]
        
        # 生成输出内容
        if output_format.lower() == "json":
            output_content = json.dumps(openapi_spec, indent=2, ensure_ascii=False)
        else:
            # 尝试导入yaml
            try:
                import yaml
                output_content = yaml.dump(openapi_spec, sort_keys=False, allow_unicode=True, default_flow_style=False)
            except ImportError:
                return "❌ 生成YAML格式需要安装pyyaml库，请执行 `pip install pyyaml`，或者使用json格式"
        
        # 保存到文件
        if output_path:
            try:
                with open(output_path, 'w', encoding='utf-8') as f:
                    f.write(output_content)
                return f"""✅ OpenAPI 3.0文档生成成功！
**文件路径**: {output_path}
**格式**: {output_format}
**接口数量**: {len(openapi_spec['paths'])} 个
**服务器地址**: {server_url}
"""
            except Exception as e:
                return f"❌ 保存文件失败: {str(e)}"
        else:
            # 直接返回内容
            return f"""✅ OpenAPI 3.0文档生成成功！
**格式**: {output_format}
**接口数量**: {len(openapi_spec['paths'])} 个
**服务器地址**: {server_url}

```{'yaml' if output_format == 'yaml' else 'json'}
{output_content[:3000]}{'... 内容过长已截断' if len(output_content) > 3000 else ''}
```
"""
    
    except Exception as e:
        import traceback
        traceback.print_exc()
        return f"❌ 生成OpenAPI文档失败: {str(e)}"

def _normalize_path(url: str) -> str:
    """归一化路径，识别路径参数（将数字、UUID等动态部分替换为{param}）"""
    from urllib.parse import urlparse
    parsed = urlparse(url)
    path_parts = parsed.path.split('/')
    normalized_parts = []
    
    # 常见路径参数模式
    import re
    uuid_pattern = re.compile(r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', re.I)
    number_pattern = re.compile(r'^\d+$')
    hash_pattern = re.compile(r'^[0-9a-f]{16,}$', re.I)
    
    for part in path_parts:
        if not part:
            continue
        # 识别UUID
        if uuid_pattern.match(part):
            normalized_parts.append("{id}")
        # 识别纯数字ID
        elif number_pattern.match(part):
            normalized_parts.append("{id}")
        # 识别哈希值
        elif hash_pattern.match(part):
            normalized_parts.append("{hash}")
        else:
            normalized_parts.append(part)
    
    normalized_path = '/' + '/'.join(normalized_parts)
    return normalized_path if normalized_path else '/'

def _extract_path_params(path: str) -> List[str]:
    """从归一化的路径中提取参数名"""
    import re
    params = re.findall(r'\{(\w+)\}', path)
    return list(set(params))

def _infer_schema(content: str) -> Dict:
    """根据内容推断JSON Schema"""
    import json
    try:
        data = json.loads(content)
        schema = _json_to_schema(data)
        schema['example'] = data
        return schema
    except:
        # 不是JSON，返回字符串类型
        return {
            "type": "string",
            "example": content[:100] + ('...' if len(content) > 100 else '')
        }

def _json_to_schema(data) -> Dict:
    """将JSON数据转换为JSON Schema"""
    if isinstance(data, dict):
        properties = {}
        required = []
        for key, value in data.items():
            properties[key] = _json_to_schema(value)
            required.append(key)
        return {
            "type": "object",
            "properties": properties,
            "required": required
        }
    elif isinstance(data, list):
        if data:
            items = _json_to_schema(data[0])
        else:
            items = {"type": "object"}
        return {
            "type": "array",
            "items": items
        }
    elif isinstance(data, str):
        # 尝试识别格式
        import re
        if re.match(r'^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}', data):
            return {"type": "string", "format": "date-time"}
        elif re.match(r'^https?://', data):
            return {"type": "string", "format": "uri"}
        elif re.match(r'^[\w\.-]+@[\w\.-]+\.\w+$', data):
            return {"type": "string", "format": "email"}
        else:
            return {"type": "string"}
    elif isinstance(data, int):
        return {"type": "integer"}
    elif isinstance(data, float):
        return {"type": "number"}
    elif isinstance(data, bool):
        return {"type": "boolean"}
    elif data is None:
        return {"type": "null"}
    else:
        return {"type": "string"}

def _get_status_description(status_code: int) -> str:
    """获取HTTP状态码描述"""
    status_map = {
        200: "OK",
        201: "Created",
        204: "No Content",
        400: "Bad Request",
        401: "Unauthorized",
        403: "Forbidden",
        404: "Not Found",
        405: "Method Not Allowed",
        500: "Internal Server Error",
        502: "Bad Gateway",
        503: "Service Unavailable"
    }
    return status_map.get(status_code, "HTTP Status " + str(status_code))

def cli_main():
    """CLI入口函数，不需要MCP也能直接运行"""
    # 支持两种模式：1. 传统的 命令 + 参数 模式 2. 直接传文件路径（默认执行analyze命令）
    if len(sys.argv) == 2 and not sys.argv[1].startswith(('-', '--')):
        # 直接传文件路径，默认使用analyze命令
        sys.argv.insert(1, 'analyze')
    
    parser = argparse.ArgumentParser(description="HAR文件分析工具")
    subparsers = parser.add_subparsers(dest="command", required=True, help="可用命令")
    
    # 分析命令
    analyze_parser = subparsers.add_parser("analyze", help="全面分析HAR文件")
    analyze_parser.add_argument("file_path", help="HAR文件路径")
    
    # 错误检测命令
    error_parser = subparsers.add_parser("detect-errors", help="检测错误请求")
    error_parser.add_argument("file_path", help="HAR文件路径")
    
    # 提取API命令
    api_parser = subparsers.add_parser("extract-api", help="提取API接口文档")
    api_parser.add_argument("file_path", help="HAR文件路径")
    api_parser.add_argument("--include-static", action="store_true", help="包含静态资源")
    
    # 性能分析命令
    perf_parser = subparsers.add_parser("analyze-perf", help="分析性能问题")
    perf_parser.add_argument("file_path", help="HAR文件路径")
    perf_parser.add_argument("--slow-threshold", type=int, default=1000, help="慢请求阈值(ms)")
    
    # 生成OpenAPI命令
    openapi_parser = subparsers.add_parser("generate-openapi", help="生成OpenAPI 3.0文档")
    openapi_parser.add_argument("file_path", help="HAR文件路径")
    openapi_parser.add_argument("--format", choices=["yaml", "json"], default="yaml", help="输出格式")
    openapi_parser.add_argument("--output", help="输出文件路径")
    openapi_parser.add_argument("--server-url", help="API服务器地址")
    openapi_parser.add_argument("--include-static", action="store_true", help="包含静态资源")
    
    args = parser.parse_args()
    
    try:
        if args.command == "analyze":
            result = analyze_har_comprehensive(args.file_path)
            print(result)
        elif args.command == "detect-errors":
            result = detect_error_requests(args.file_path)
            print(result)
        elif args.command == "extract-api":
            result = extract_api_document(args.file_path, include_static=args.include_static)
            print(result)
        elif args.command == "analyze-perf":
            result = analyze_performance(args.file_path, slow_threshold=args.slow_threshold)
            print(result)
        elif args.command == "generate-openapi":
            result = generate_openapi_spec(
                args.file_path,
                output_format=args.format,
                output_path=args.output,
                server_url=args.server_url,
                include_static=args.include_static
            )
            print(result)
    except Exception as e:
        print(f"❌ 执行失败: {str(e)}", file=sys.stderr)
        sys.exit(1)

# 支持直接运行
if __name__ == "__main__":
    cli_main()