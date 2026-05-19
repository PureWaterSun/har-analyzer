import json
import os
from typing import List, Dict, Optional, Any, Generator
from dataclasses import dataclass
from datetime import datetime

# 尝试导入ijson，可选依赖，用于大文件流式解析
try:
    import ijson
    HAS_IJSON = True
except ImportError:
    HAS_IJSON = False

@dataclass
class RequestSummary:
    """请求摘要信息"""
    index: int
    method: str
    url: str
    status_code: int
    status_text: str
    content_type: str
    response_size: int
    response_time: float
    started_time: str

@dataclass
class RequestDetail:
    """请求详细信息"""
    summary: RequestSummary
    request_headers: List[Dict[str, str]]
    query_params: List[Dict[str, str]]
    request_body: Optional[str]
    response_headers: List[Dict[str, str]]
    response_body: Optional[str]
    timings: Dict[str, Optional[float]]

class HARParser:
    """HAR文件解析器
    支持大文件流式解析，避免一次性加载整个文件到内存
    """
    
    def __init__(self, har_file_path: str, use_streaming: Optional[bool] = None, chunk_size: int = 1024*1024):
        """
        初始化HAR解析器
        :param har_file_path: HAR文件路径
        :param use_streaming: 是否使用流式解析，默认自动判断（文件>256KB时自动启用）
        :param chunk_size: 流式解析时的块大小，默认1MB
        """
        self.har_file_path = har_file_path
        self.chunk_size = chunk_size
        self.har_data: Optional[Dict[str, Any]] = None
        self.entries: List[Dict[str, Any]] = []
        self._file_size = self._get_file_size()
        
        # 自动判断是否使用流式解析
        if use_streaming is None:
            self.use_streaming = HAS_IJSON and self._file_size > 256 * 1024
        else:
            self.use_streaming = use_streaming and HAS_IJSON
            
        self._load_har_file()
    
    def _get_file_size(self) -> int:
        """获取文件大小（字节）"""
        if not os.path.exists(self.har_file_path):
            raise FileNotFoundError(f"HAR文件不存在: {self.har_file_path}")
        return os.path.getsize(self.har_file_path)
    
    def _load_har_file(self) -> None:
        """加载并解析HAR文件，自动选择解析方式"""
        if self.use_streaming:
            self._load_streaming()
        else:
            self._load_standard()
    
    def _load_standard(self) -> None:
        """标准加载方式，适合小文件"""
        try:
            with open(self.har_file_path, 'r', encoding='utf-8') as f:
                self.har_data = json.load(f)
        except json.JSONDecodeError:
            raise ValueError(f"无效的JSON格式: {self.har_file_path}")
        
        if not self.har_data or 'log' not in self.har_data or 'entries' not in self.har_data['log']:
            raise ValueError("无效的HAR文件格式，缺少log.entries字段")
        
        self.entries = self.har_data['log']['entries']
    
    def _load_streaming(self) -> None:
        """流式加载方式，适合大文件
        仅加载entries列表，不加载整个JSON对象到内存
        """
        self.entries = []
        try:
            with open(self.har_file_path, 'rb') as f:
                # 流式解析entries数组
                entries = ijson.items(f, 'log.entries.item')
                for entry in entries:
                    self.entries.append(entry)
        except Exception as e:
            # 如果流式解析失败，回退到标准解析
            self.use_streaming = False
            self._load_standard()
    
    def iter_entries(self) -> Generator[tuple[int, Dict[str, Any]], None, None]:
        """迭代所有请求条目，内存友好"""
        if self.use_streaming and not self.entries:
            # 如果是流式模式且尚未加载所有条目，重新流式读取
            with open(self.har_file_path, 'rb') as f:
                entries = ijson.items(f, 'log.entries.item')
                for idx, entry in enumerate(entries):
                    yield idx, entry
        else:
            for idx, entry in enumerate(self.entries):
                yield idx, entry
    
    def get_total_requests(self) -> int:
        """获取请求总数"""
        return len(self.entries)
    
    def get_request_list(self, 
                        methods: Optional[List[str]] = None,
                        status_categories: Optional[List[str]] = None,
                        content_types: Optional[List[str]] = None,
                        search_term: Optional[str] = None,
                        limit: Optional[int] = None,
                        offset: int = 0) -> List[RequestSummary]:
        """
        获取请求列表，支持筛选和搜索，内存友好
        :param methods: 筛选的请求方法列表，如['GET', 'POST']
        :param status_categories: 状态码分类，如['2xx', '4xx', '5xx']
        :param content_types: 内容类型筛选，如['json', 'html', 'image']
        :param search_term: 搜索关键词，支持在URL、请求头、响应头、请求体、响应体中搜索
        :param limit: 返回结果数量限制
        :param offset: 返回结果偏移量
        """
        result = []
        count = 0
        
        for idx, entry in self.iter_entries():
            if idx < offset:
                continue
                
            request = entry['request']
            response = entry['response']
            timings = entry['timings']
            
            # 方法筛选
            if methods and request['method'] not in methods:
                continue
            
            # 状态码筛选
            status_code = response['status']
            status_category = f"{status_code // 100}xx"
            if status_categories and status_category not in status_categories:
                continue
            
            # 获取内容类型
            content_type = self._get_content_type(response)
            if content_types and content_type not in content_types:
                continue
            
            # 搜索筛选
            if search_term and not self._matches_search(entry, search_term.lower()):
                continue
            
            # 计算响应时间
            total_time = sum(v for v in timings.values() if isinstance(v, (int, float)) and v > 0)
            
            # 格式化时间
            started_time = datetime.fromisoformat(entry['startedDateTime'].replace('Z', '+00:00')).astimezone().strftime('%Y-%m-%d %H:%M:%S')
            
            summary = RequestSummary(
                index=idx,
                method=request['method'],
                url=request['url'],
                status_code=status_code,
                status_text=response['statusText'],
                content_type=content_type,
                response_size=response.get('content', {}).get('size', response.get('bodySize', 0)),
                response_time=round(total_time, 2),
                started_time=started_time
            )
            
            result.append(summary)
            count += 1
            
            if limit and count >= limit:
                break
        
        return result
    
    def get_request_detail(self, index: int) -> Optional[RequestDetail]:
        """获取指定索引的请求详细信息"""
        if index < 0 or index >= len(self.entries):
            return None
        
        entry = self.entries[index]
        request = entry['request']
        response = entry['response']
        timings = entry['timings']
        
        # 获取摘要
        summary = self.get_request_list()[index]
        
        # 请求头
        request_headers = [{'name': h['name'], 'value': h['value']} for h in request['headers']]
        
        # 查询参数
        query_params = [{'name': q['name'], 'value': q['value']} for q in request.get('queryString', [])]
        
        # 请求体
        request_body = None
        if 'postData' in request and 'text' in request['postData']:
            request_body = request['postData']['text']
            # 尝试格式化JSON
            try:
                parsed = json.loads(request_body)
                request_body = json.dumps(parsed, indent=2, ensure_ascii=False)
            except:
                pass
        
        # 响应头
        response_headers = [{'name': h['name'], 'value': h['value']} for h in response['headers']]
        
        # 响应体
        response_body = None
        if 'content' in response and 'text' in response['content']:
            response_body = response['content']['text']
            # 尝试格式化JSON
            try:
                if 'application/json' in response['content'].get('mimeType', ''):
                    parsed = json.loads(response_body)
                    response_body = json.dumps(parsed, indent=2, ensure_ascii=False)
            except:
                pass
        
        # 时间分析
        timing_dict = {
            'dns': timings.get('dns') if timings.get('dns', -1) >= 0 else None,
            'connect': timings.get('connect') if timings.get('connect', -1) >= 0 else None,
            'ssl': timings.get('ssl') if timings.get('ssl', -1) >= 0 else None,
            'send': timings.get('send') if timings.get('send', -1) >= 0 else None,
            'wait': timings.get('wait') if timings.get('wait', -1) >= 0 else None,
            'receive': timings.get('receive') if timings.get('receive', -1) >= 0 else None,
            'total': round(sum(v for v in timings.values() if isinstance(v, (int, float)) and v > 0), 2)
        }
        
        return RequestDetail(
            summary=summary,
            request_headers=request_headers,
            query_params=query_params,
            request_body=request_body,
            response_headers=response_headers,
            response_body=response_body,
            timings=timing_dict
        )
    
    def search_requests(self, search_term: str, limit: int = 50) -> List[RequestSummary]:
        """
        搜索请求，流式处理，不需要加载整个文件到内存
        :param search_term: 搜索关键词
        :param limit: 最大返回结果数
        """
        return self.get_request_list(search_term=search_term, limit=limit)
    
    def _get_content_type(self, response: Dict[str, Any]) -> str:
        """获取响应内容类型分类"""
        content_type_header = next((h for h in response['headers'] if h['name'].lower() == 'content-type'), None)
        if not content_type_header:
            return 'other'
        
        content_type = content_type_header['value'].lower()
        
        if 'text/html' in content_type:
            return 'html'
        if 'text/css' in content_type:
            return 'css'
        if 'javascript' in content_type or 'text/js' in content_type:
            return 'js'
        if 'application/json' in content_type:
            return 'json'
        if 'image/' in content_type:
            return 'image'
        
        return 'other'
    
    def _matches_search(self, entry: Dict[str, Any], search_term: str) -> bool:
        """检查请求是否匹配搜索关键词"""
        request = entry['request']
        response = entry['response']
        
        # 基本信息
        basic_info = [
            request['url'],
            request['method'],
            str(response['status']),
            response['statusText']
        ]
        if any(search_term in s.lower() for s in basic_info):
            return True
        
        # 请求头
        if any(search_term in f"{h['name']}: {h['value']}".lower() for h in request['headers']):
            return True
        
        # 响应头
        if any(search_term in f"{h['name']}: {h['value']}".lower() for h in response['headers']):
            return True
        
        # 查询参数
        if 'queryString' in request:
            if any(search_term in f"{q['name']}={q['value']}".lower() for q in request['queryString']):
                return True
        
        # 请求体
        if 'postData' in request and 'text' in request['postData']:
            if search_term in request['postData']['text'].lower():
                return True
        
        # 响应体
        if 'content' in response and 'text' in response['content']:
            if search_term in response['content']['text'].lower():
                return True
        
        # Cookie
        if 'cookies' in request:
            if any(search_term in f"{c['name']}={c['value']}".lower() for c in request['cookies']):
                return True
        
        return False
