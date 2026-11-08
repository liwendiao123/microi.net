"""ByteTrack 的有界匹配适配；上游 MIT 许可见同目录 LICENSE/UPSTREAM.json。

本节点最多 30 个目标，使用已有 SciPy，避免新增 lap/cython_bbox 原生依赖。
虚拟未匹配节点参与全局分配，不能先无门限 Hungarian 再删边而丢失可行匹配。
"""
import numpy as np
from scipy.optimize import linear_sum_assignment


def linear_assignment(cost_matrix, thresh):
    cost = np.asarray(cost_matrix, dtype=float)
    n, m = cost.shape
    if not n or not m:
        return np.empty((0, 2), dtype=int), tuple(range(n)), tuple(range(m))
    # 每侧未匹配代价之和等于阈值；非法边始终比两个未匹配节点更昂贵。
    matrix = np.full((n+m, n+m), 1e6)
    matrix[:n, :m] = np.where(np.isfinite(cost) & (cost <= thresh), cost, 1e6)
    matrix[np.arange(n), m+np.arange(n)] = thresh/2 + 1e-10
    matrix[n+np.arange(m), np.arange(m)] = thresh/2 + 1e-10
    matrix[n:, m:] = 0
    rows, cols = linear_sum_assignment(matrix)
    matches = np.array([(i, j) for i, j in zip(rows, cols)
                        if i < n and j < m and cost[i, j] <= thresh], dtype=int).reshape(-1, 2)
    return matches, tuple(sorted(set(range(n))-set(matches[:, 0]))), tuple(sorted(set(range(m))-set(matches[:, 1])))


def iou_distance(atracks, btracks):
    a = np.asarray([x if isinstance(x, np.ndarray) else x.tlbr for x in atracks], dtype=float).reshape(-1, 4)
    b = np.asarray([x if isinstance(x, np.ndarray) else x.tlbr for x in btracks], dtype=float).reshape(-1, 4)
    if not len(a) or not len(b):
        return np.ones((len(a), len(b)))
    intersection = np.maximum(0, np.minimum(a[:, None, 2:], b[None, :, 2:])-np.maximum(a[:, None, :2], b[None, :, :2])).prod(axis=2)
    area_a = np.maximum(0, a[:, 2:]-a[:, :2]).prod(axis=1)
    area_b = np.maximum(0, b[:, 2:]-b[:, :2]).prod(axis=1)
    return 1-intersection/np.maximum(1e-12, area_a[:, None]+area_b[None, :]-intersection)


def fuse_score(cost_matrix, detections):
    if not cost_matrix.size:
        return cost_matrix
    return 1-(1-cost_matrix)*np.asarray([d.score for d in detections])[None, :]
