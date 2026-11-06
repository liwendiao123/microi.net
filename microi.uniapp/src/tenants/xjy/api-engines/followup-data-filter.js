/*
 * V8 Event
 * TableKey: Diy_GenjinJL
 * EventType: ServerDataV8
 * Version: v1.0.2
 * Function:
 * - 按历史回访标记投影跟进类型，不批量改写历史数据。
 */

V8.Form.RecordType = Number(V8.Form.ShifouYHFSC) === 1 ? 'return_visit' : 'manual';
