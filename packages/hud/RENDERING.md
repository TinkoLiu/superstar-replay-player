# 渲染参考

以下是原客户端的静态分析依据，不是当前 Pixi 实现的 API 文档。地址对应完整版 SuperStar.exe；提到的伪代码、汇编与调查文件属于外部分析记录，不随包分发。当前实现入口见 [README](README.md)。

## 音准游标：位置与角度控制

基准：完整版原版`client-full/SuperStar.exe`，SHA256 `097b6ba72f4c103a5b2b54669f1105286123ff885ac7425742a85cc2f089ddad`。本次只做静态分析，没有启动客户端、执行原生函数或修改二进制。

### 调用链与输入

```text
0x4A6570 评分/记录恢复
  P+1180 测得音高，P+1176 目标音高
  P+1188 单次分数，P+1200 分类
        ↓
0x4ABE30 → 0x54D8D0 设置UI目标位置及误差
        ↓
0x559740 → 0x558600 → 0x54D9C0 普通游标逐帧更新
                                      ↓
                  节点+80/+84/+88 位置，节点+44旋转矩阵
                  0x74AC20 / 0x74A810 更新节点
```

P=controller+playerIndex*0x6D3E4。UI与P不是同一个对象。

#### 分类不是“有无音高”

0x4A6570本地评分路径明确设置P+1200：

| 单次得分   | 分类 | 显示色 |
| ---------- | ---- | ------ |
| 100        | 0    | 绿     |
| 非0且非100 | 1    | 黄     |
| 0          | 2    | 红     |

记录恢复路径从字段9读取分类。因此显示不是只看音高差，也不是显示累计比例。

### 1. 音高映射到目标Y（0x54D8D0）

输入：measuredPitch=P+1180、targetPitch=P+1176、category=P+1200。

```text
wasValid = UI.hasPitch
hasPitch = measuredPitch != 0
hasTarget = targetPitch != 0

shownPitch = (category == 0) ? targetPitch : measuredPitch
shownPitch = clamp(shownPitch, minPitch, maxPitch)

targetY = bottom
          - (shownPitch-minPitch)/(maxPitch-minPitch)
            * (bottom-top) * pitchScale
pitchError = targetPitch - shownPitch
```

字段：minPitch=UI+128(int)，maxPitch=UI+124(int)，top=UI+100(float)，bottom=UI+104(float)，pitchScale=全局float 0xADCA20（初值1，不能硬编码永远1）。结果targetY存UI+136，pitchError存UI+140。hasPitch/wasValid/hasTarget分别为UI+133/+134/+135。

**重要：满分时先用目标音高替换测得音高。** 在目标处于显示音域内时，游标对准目标，误差归零；不是忠实绘制所有细小音高抖动。映射后还会做下一节的位置平滑，除首次有效音高外不必当帧瞬移。

hasPitch依据原始measuredPitch判断，不因满分时替换成targetPitch而改变。未检测到音高也不直接跳过整个位置更新。

### 2. 逐帧纵向移动（0x54D9C0）

节点由全局0xAE479C→0x47BFB0(0)取得；位置存节点+80/+84/+88。此函数保留X和Z，只修改Y；不是屏幕像素坐标，也不负责初始化固定X。

普通调用中传入的目标Y就是UI+136：

```text
delta = targetY - node.y
if 0 < delta < 0.01:     delta =  0.04
if -0.01 < delta < 0:    delta = -0.04

if hasPitch and not wasValid:
    newY = targetY
else:
    newY = node.y + delta * dt * 30
    if delta > 0:
        newY = min(newY, targetY)
    else:
        newY = max(newY, targetY)

node.y = newY
```

- 边界为严格不等号：恰好±0.01不替换；0不替换。
- 首次恢复有效音高直接定位，避免从无音高处缓慢追上。
- 普通帧为比例追随，最后限制不越过目标；不是匀速移动，也不是单纯固定时长Tween。
- 60FPS且dt=1/60时，大间距一帧走剩余差的一半；小差会被0.04规则加速并限幅。
- 0x54DA6B..0x54DA9A汇编已核对越界比较，未依赖Hex-Rays未定义的x87伪变量。

### 3. 倾角（0x54DAB6..0x54DAFB）

有目标音符时：

```text
alpha = min(dt * 15, 1)
referenceAngle = UI+148
angle = referenceAngle + (pitchError * 0.1 - referenceAngle) * alpha
node.rotation = axisAngle(angle, axis=(0,0,1))
```

无目标音符（UI+135==0）时，直接写angle=0，并把材质置灰；位置更新仍先执行。

- **角度由音高误差决定，不由游标移动速度/轨迹斜率决定。**
- pitchError=目标−用于显示的限幅音高：唱低为正，唱高为负。满分分类正常情况下误差0。
- 单位是**弧度**：0x7538F0直接cos(angle)/sin(angle)，建立绕Z轴旋转矩阵，无度→弧度转换。
- 0.1 rad/音高单位约5.72958°/音高单位，是alpha插值前目标角度系数；最终角度还受alpha和referenceAngle影响。
- 旋转矩阵直接写节点+44。其线性九元素在Z轴情况下为`[cosθ,sinθ,0, -sinθ,cosθ,0, 0,0,1]`。屏幕视觉的顺/逆时针还取决于节点父变换、投影和网格本身朝向，不单凭误差符号命名。
- 本函数没有单独±最大倾角clamp；显示音高限幅会间接限制误差，alpha仅限制上界1。

#### 关键纠正：不要擅自当成上一帧角度反馈

0x558600明确按值传入UI+148。0x54D9C0只写节点旋转矩阵，**没有把算出的angle写回UI+148，也没有从当前旋转矩阵读回上一帧角度**。构造0x55AC50把UI+148初始化0；本次直接引用扫描未找到普通UI的后续赋值，但未穷尽所有别名/批量写。

所以复现时不能自行追加`UI+148=angle`，那会变成另一种低通滤波器。当前证据可确定的是“朝referenceAngle输入做一次插值”，不是已证明的递归角度平滑。

在referenceAngle保持0、dt=1/60的条件下：

| pitchError | 实际写入角度          |
| ---------- | --------------------- |
| +1         | +0.025rad，约+1.4324° |
| -1         | -0.025rad，约-1.4324° |
| 0          | 0                     |

### 4. GroupSweetPerform特殊分支

0x558600遇全局AE4798+108==3时，动态转换到`GroupSweetPerform`，改走0x5582B0→0x5528B0。

- 主游标仍读取同样的UI字段；部分句段类型3还更新第二个游标（节点索引1）。
- 高度H=(bottom-top)*pitchScale。
- 若上一帧处于下移区，先在计算前把当前Y加回H；执行同样的delta修正、首次有效音高定位和dt*30平滑。
- 依据句段/玩家标志，最终输出Y或Y−H，并记录下移标志。这是显示分区切换，不是音高本身减了一个八度。
- 节点scale写0.7；X/Z保留。
- 倾角仍是`referenceAngle+(error*0.1-referenceAngle)*min(dt*15,1)`；第二游标的参考角度来自该模式对象+852。

该分支的全部模式/句段中文含义未硬猜；普通单游标逻辑与特殊双游标逻辑分开保留。

### 证据与验证层级

完整伪代码：`0x4a6570.c`、`0x4abe30.c`、`0x54d8d0.c`、`0x54d9c0.c`、`0x558600.c`、`0x559740.c`、`0x7538f0.c`、`0x55ac50.c`、`0x5582b0.c`、`0x5528b0.c`。

机器码：`cursor-position-angle-asm.json`。引用扫描：`cursor-angle-refs.json`、`cursor-angle-float-writers.json`（后者仅非栈/非ebp的直接浮点store筛选，不是完整别名证明）。

尚未实机验证坐标视觉方向、父节点变换、固定X初始值和UI+148可能的间接覆盖。以上公式对正常有限输入、有效音域及非负dt描述原版主路径；不把现代重写的防御性处理添加成原版行为。

## 音高 note 条：素材与控制逻辑

范围：完整版原版SuperStar.exe，只读静态分析。这里是供录像播放器显示的谱面目标音符，不是麦克风音高游标，也不是重新实现判分器。函数伪代码证据在`D:/ss/analysis/full/0x*.c`。

### 1. 已确认的实际素材

`0x55C060`（字符串标注`PerformCalculate::BuildNotesAndLyrics`）明确加载`UIRes/Images/Game/note.png`，传给`CNDLUINote`。

| 文件           | 源尺寸  | 用途/证据                                      |
| -------------- | ------- | ---------------------------------------------- |
| note.png       | 32×8    | 普通音符条原始贴图，0x55C060                   |
| notelan.png    | 32×8    | 纹理槽88；双人分支一方，0x47D350/0x55C060      |
| notehong.png   | 32×8    | 纹理槽89；双人分支另一方，同上                 |
| notezi.png     | 32×8    | 纹理槽90已确认加载；本轮不硬指定其全部使用场景 |
| whitebang.png  | 8×80    | Rap状态0                                       |
| redbang.png    | 8×80    | Rap状态1、6                                    |
| greenbang.png  | 8×80    | Rap状态2                                       |
| bluebang.png   | 8×80    | Rap状态3、5                                    |
| yellowbang.png | 8×80    | Rap状态4、7                                    |
| particle.png   | 256×256 | 0x6A12E0加载的音符装饰粒子图集；不是音符条底图 |

Rap颜色映射由`0x55D0D0`纹理槽66..70初始化和`0x69FE60`共同确认。**这些状态号不等于游标的0绿/1黄/2红分类。** 录像结果可能提前到达，显示层仅在竖条左沿到达判定线 x=187 后使用结果色，之前保留初始色。

槽63..65分别为 `explode_back.png`（197×88）、`explode_back2.png`（148×88）、`explode.png`（18×83）。`0x6A0220`过线触发，`0x69EEA0`在40ms后结束，`0x69F1C0`绘制固定三层：位置(59,440)/(91,441)/(182,444)，HUD减去Y偏移323；透明度在20ms达到峰值，底层0.5→1→0.5，另两层0→1→0加法混合（`0x664AF0`的0x100分支）。无需粒子或着色器。播放器按过线时间重建闪光，拖动和离线导出不依赖上一帧；减少动态效果模式关闭闪光。原资源校验见 `assets/note/rap-flash-manifest.json`。

所有上述PNG是原资源逐字节复制；对应素材目录的 `manifest.json`保留原路径、索引ID、pack/offset、key和SHA256。重新计算新版路径散列后，额外找回了此前未命名的notelan/notehong/notezi/bluebang。

### 2. note与歌词/句分组

`0x55C060`从谱面歌词/句节点获取其音符列表，组成一组几何，交`0x6A0290`（`CNDLUINote::AddNotes`）。每组1..100个音符，输入条目16字节，含开始X、结束X、中心Y及特殊标志。

一组对应一个184字节CNDLUINote对象；歌词文字是另一套192字节对象，不能混同。

音符条具有各自start/end/pitch。相邻音符在同一组内连成带状几何，而不是每个音符都独立加圆头。

### 3. 时间与音高坐标

设当前谱面时间t（秒）、音符开始s和结束e（秒）、音高p：

```text
speed = UI+116
baseX = UI+108
rangeHeight = UI+104 - UI+100

startX = baseX + s * speed
endX   = baseX + e * speed
Y      = bottom - (p-minPitch)/(maxPitch-minPitch) * rangeHeight

scrollX = -t * speed
screenStartX = baseX + (s-t) * speed
screenEndX   = baseX + (e-t) * speed
```

- x/y是原渲染的归一化坐标，不是源PNG像素。播放器可分别乘视口宽高。
- 默认baseX构造值约0.1912499964；这是初始化值，不声称所有模式永不覆盖。
- 0x55C060：输入对象+492==4时speed=0.458984375，否则0.341796875。原1024宽度下分别为470、350像素/秒。后续已确认为CSongInfo+492内部歌曲语种类别（原元数据5→内部4），不是难度；网页按song-categories.ts查ID，未知/冲突默认350。
- UI+112也初始化为speed，用于建几何；若之后速度变化，不能只改滚动速度而忽略几何重建/原有处理。
- min/max取谱面的最低/最高音高；若min>max-2，则min减1、max加1，避免单音曲目零音域。
- 普通模式rangeHeight=bottom-top。GroupSweetPerform（模式3）用`(bottom-top-0.0026041667)*0.5`，同时全局pitchScale=0.5；普通模式pitchScale=1。游标文档中的该缩放来源在本轮得到补齐。
- `0x55D0D0`普通初始化top约0.7797999978、bottom约0.9116700292；父变换/模式可能进一步调整，网页不应把源PNG大小当成这些布局值。

**note的Y由谱面音高决定，不追随演唱者音高，也不经过游标dt\*30的平滑。** 播放器拖动录像时应以绝对t重算位置，而不是持续累加位移。

### 4. 原版三段纹理与连接段

`0x6A0290`使用UV：

- 左端：u=0..0.25 → 原图x=0..8。
- 中间及连接段：u=0.25..0.75 → 原图x=8..24。
- 右端：u=0.75..1 → 原图x=24..32。
- v均为0..1。

已无损拆好`note-left.png`（8×8）、`note-middle.png`（16×8）、`note-right.png`（8×8），拼回后逐像素等于原图。其他三张32×8变体可采用相同UV区域，不必改变原文件。

几何尺寸：

```text
height = 0.01171875 * pitchScale
capWidth = 0.0087890625       // 构造器+48，普通建条分支未跟随pitchScale改变
```

标准1024×768坐标、scale=1时：height=9px，单侧capWidth=9px。**源贴图8像素高，不意味着原版显示也恰好8像素高。**

对组内第i个音符（Si,Ei,Yi），半高h=height/2：

1. 首端帽：X从S0到S0+capWidth，Y为Y0±h，使用左端UV。
2. 每个音符主体：X从Si+capWidth到Ei-capWidth，Y为Yi±h，使用中段UV。
3. 相邻连接：从(Ei-capWidth,Yi±h)接到(Si+1+capWidth,Yi+1±h)，使用中段UV。因此音高变化处是一条斜连接带，不是两个独立胶囊。
4. 最后端帽：X从Elast-capWidth到Elast，Y为Ylast±h，使用右端UV。

总计2N+1个四边形，8N+4个顶点。每四点按左上/左下/右上/右下排列，索引三角形为(0,1,3)、(0,3,2)。做WebGL或Canvas三角形贴图时可直接采用此结构。

原函数未见对`Ei-Si < 2*capWidth`的主体宽度自动取max(0)；不要把现代UI胶囊控件的最小宽度策略冒充原版。若只做简化播放器，可另选策略，但应标为近似。

### 5. 更新、裁剪与显示

`0x559740 → 0x54D2A0`把共享平移X设为`-t*speed`，再逐个更新可见组。

- 0x69EF20：`groupBaseX + scrollX < 1`，进入右侧视界。
- 0x69EF40：`groupBaseX + groupWidth + scrollX < 0`，整组从左侧离开。
- groupWidth为最后音符结束X减第一个音符开始X。
- 0x69EF00控制对象+60启用标志。
- 0x6A0220仅更新启用对象，调用0x69F3B0；最终节点位置=组基准+共享平移+对象偏移（+172/+176/+180）。
- 0x69F910负责绘制。普通音符进入几何批处理，Rap分支直接绘制节点；不是每帧重新计算所有顶点。

录像播放器可以等价地按绝对时间筛选可见组；无需复刻客户端只向前推进的索引，才能支持倒放/seek。

### 6. 颜色和动态效果，不要套用游标规则

普通note的初始材质为白色，显示原纹理。双人分支根据玩家字段选择notelan/notehong；不是用每帧音高误差把整条note变红黄绿。

`0x69F910`另绘制装饰层：类别5给装饰材质(0.5,0.5,1)，类别6给(1,0.5,0.5)，类别7给(1,1,0.5)。这些是装饰层设置，不能据此给底图统一染色。

`0x6A1B40`沿各段几何随机布置装饰粒子，间隔为0.018/0.016/0.009，记录随机相位与幅度。`0x69F140`以时间生成正弦表，`0x69F910`叠加小幅Y摆动和缩放；另有旋转/亮度更新。没有随机种子/原始帧状态时，不能声称录像播放器的粒子位置可逐帧精确复现。

Rap音符单独处理：固定竖条，而非普通音高胶囊。0x6A0290的Rap几何宽`pitchScale*0.0078125`，竖向高度使用rangeHeight。状态贴图映射见上表。0x6A0220在Rap对象当前状态等于初始状态且显示X<=0.18261719时切到白色状态0并触发相关效果。`0x54E390`还解码每两bit一个的四项结果来改变Rap状态，不能与游标分类混用。

### 证据地址

构建/布局0x55C060；布局初始化0x55D0D0；几何0x6A0290；对象构造0x6A1740；滚动0x54D2A0；坐标0x69F3B0；更新0x6A0220；显隐0x69EF00/0x69EF20/0x69EF40；绘制0x69F910；换底图0x69FFE0；Rap换色0x69FE60；Rap结果0x54E390；粒子初始化0x6A12E0/0x6A1B40；粒子时间0x69F140/0x69F8B0。
