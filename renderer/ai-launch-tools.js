// 工具名称、参数与模型描述共用一份定义，避免前端承诺的能力在主进程被当作未知工具。
(function (host, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else host.AiLaunchTools = api;
})(typeof window === 'object' ? window : globalThis, () => {
  const selector = { program: ['selector', true] };
  const schemas = {
    launch_list: {},
    launch_start: selector,
    launch_stop: selector,
    launch_restart: selector,
    launch_logs: { ...selector, lines: ['lines', false] },
  };
  const labels = {
    launch_list: '查看程序',
    launch_start: '启动程序',
    launch_stop: '停止程序',
    launch_restart: '重启程序',
    launch_logs: '查看程序日志',
  };
  const descriptions = {
    launch_list: '列出服务进程面板所有程序的 ID、完整名称、配置和真实运行状态。操作程序前先查看；端口响应不能当作本程序就绪或归属证明。',
    launch_start: '按 ID 或完整名称启动已配置的程序，返回真实进程状态；启动受理不等于服务已就绪。',
    launch_stop: '停止服务进程面板管理的指定程序。只停止服务核验为自有的进程，不停止陌生端口监听者。',
    launch_restart: '停止成功后重新启动指定程序；停止失败时不会继续启动。',
    launch_logs: '读取指定程序本次运行已有的日志。恢复后的历史运行可能没有内存日志，不得据此认定没有错误。',
  };
  const fieldDescriptions = {
    program: 'launch_list 返回的 ID（优先）或程序完整名称；不能用模糊简称',
    lines: '最后多少行日志，整数 1..200，默认 50',
  };
  const tools = Object.entries(schemas).map(([name, schema]) => ({
    type: 'function',
    function: {
      name,
      description: descriptions[name],
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: Object.fromEntries(Object.entries(schema).map(([field, [kind]]) => [field, {
          type: kind === 'lines' ? 'integer' : 'string',
          description: fieldDescriptions[field],
          ...(kind === 'lines' ? { minimum: 1, maximum: 200 } : {}),
        }])),
        required: Object.entries(schema).filter(([, [, required]]) => required).map(([field]) => field),
      },
    },
  }));
  const mutations = ['launch_start', 'launch_stop', 'launch_restart'];
  return { schemas, tools, labels, mutations, has: name => Object.hasOwn(schemas, name) };
});
