# halo：多模态图文检索系统（P4）

用纯 NumPy 实现微调版 OpenCLIP ViT-B/32 的图文编码与检索，另附本地网页 halo 和实验报告。

## 文件组成

| 路径 | 说明 |
| --- | --- |
| `project4-multimodal-student/` | 课程工程。只补全了 `image_encoder.py`、`text_encoder.py`、`clip.py` 中的 TODO-01~09，其余代码、权重与演示数据未改 |
| `serve_web.py` | 本地服务，只读调用课程模块，提供检索接口并托管前端 |
| `index.html` | halo 前端，单文件，可直接离线打开 |
| `.workbuddy/src/` | 前端源码（`template.html`、`styles.css`、`app.js`）与拼装脚本 `build.py` |
| `Experiment-Report/` | 实验报告 `main.pdf`、`main.tex` 及插图 `figs/` |

> `project4-multimodal-student/openclip.npz`（585 MB）超出 GitHub 单文件限制，未上传。运行前请把它放回 `project4-multimodal-student/` 目录。

## 环境

Python 3.9 及以上（实测 3.13.14），仅需 `numpy` 与 `pillow`，无需 GPU、无需联网。

## 复现

**1. 数值检查与课程用例**（在 `project4-multimodal-student/` 下）

```bash
python -m pip install -r requirements.txt
python -B test.py --check
```

预期：10 条文本 token 完全一致；图像 / 文本向量最大绝对误差 `4.32e-7` / `2.46e-7`，最小余弦 `0.99999988`；10 个课程用例 10/10 命中。

> NumPy 2.x 下 `--check` 会在对比损失处报 `ValueError`：`clip.py` 中 `similarities @ scale` 对标量用了 `@`。课程要求不改原代码，故保留原句；验证时临时改成 `similarities * scale` 即可，数值等价。

**2. 命令行检索**

```bash
python -B test.py --text "a panda"
python -B test.py --image demo_data/images/<图片文件名>.jpg
```

**3. 启动网页**（仓库根目录）

```bash
python serve_web.py
```

浏览器打开 <http://127.0.0.1:8010>。也可直接双击 `index.html` 离线演示。

**4. 修改前端后重新生成 `index.html`**（可选）

```bash
python .workbuddy/src/build.py
```

**5. 编译实验报告**（可选，需 TeX 环境）

```bash
cd Experiment-Report
xelatex main.tex
xelatex main.tex
```

## 关键结果

| 项目 | 结果 |
| --- | --- |
| 与参考对齐 | token 完全一致；最大误差 `4.32e-7`（图）/ `2.46e-7`（文）；最小余弦 `0.99999988` |
| 相似度矩阵 | 对角线均值 0.782，非对角线均值 0.548，每行领先至少 0.096 |
| 课程用例 | 文搜图 10/10，图搜文 10/10 |
| PPT 样例 | `a panda` → 第 08 行 0.713；第 08 行照片图搜文 → 0.812 |
| 对比损失 | `1.29e-5` |

> 10 个课程用例来自全量 20,000 条候选中 Top-1 命中的样本，本地图库只有 10 条，10/10 仅用于核对实现，不代表完整数据集准确率。
