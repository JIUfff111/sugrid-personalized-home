<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## 首页主题与前端工作准则

- 按页面逐个实现。当前迭代范围是 `/original-home` 首页及其业务入口组件。各入口对应的目标页面逐个安排。
- 每轮聚焦一个视觉区域或一个交互。先对照右侧对应页面的预览，再调整并核对效果。用户确认的设计写入本节。后续改动保留已确认项，用户提出调整时更新对应准则。
- 主控提供业务逻辑入口、操作目标和必要信息，不提供具体业务功能实现。前端负责按这些入口重新组织信息层级、页面布局、组件结构和界面状态，不自行扩展业务规则、数据处理或持久化功能。
- 新增的业务入口及其组件都要融入溯格个性化主题。需要新的主题元素时，按当前配色、字体、表面和交互规范设计，并逐轮确认后固化。下拉菜单、选择器、按钮、输入框等控件使用与主题一致的自定义外观，不直接沿用浏览器默认样式或通用旧式模板，同时保留键盘操作、触屏适配和可访问性语义。
- 保留「在库设备」整块首屏及其视觉结构。蓝色背景从深蓝过渡到雾白，仓库选择、带单位的居中库存数字和「登记新设备」入口放在首屏弧面内。当前库存数字为预览示例，显示值可随所选仓库变化。直接打开首页时不显示这轮登录动效带来的圆弧；从登录动效进入首页时，同一背景弧面在 SC 落位后贴合原首页首屏尺寸并持续显示。
- 首页左上角保留透明底的松诚 SC 标志和产品名「溯格 SUGRID」。沿用登录、居中到顶栏的 Logo 连续动效。顶栏下滑逐渐变浅、回滑逐渐恢复。背景、文字和 Logo 随滚动平缓过渡，避免突变及突兀的黑色或深蓝色框。
- 首页顶栏已确认。雾面随滚动距离渐显和消退。导航、搜索文字和松诚 Logo 同步在浅色与深色间缓动，两种滚动方向采用错开的换色位置，小幅来回滑动时保持当前配色。
- 首页快捷栏已确认。五个入口共用一条轻透的玻璃胶囊，桌面高度约 62px，宽度收在弧光两端以内。图标统一使用蓝色细线，配墨蓝文字和浅分隔线。悬停或键盘聚焦时只强调当前项。
- 首页经营概览和待处理事项已确认。两区共用一块连续的浅色雾面，靠留白和细分隔线划分。数字采用中等字重，周期以文字和细蓝色下划线标记，销售曲线使用细蓝线与淡填充，待办沿用快捷栏的线性图标。
- 登录后的首页弧面沿用首屏原始光学底图。从登录成功开始，先播放同一个 SC Logo 并落到左上角；落位后才由弧线左端向右端绘出弧面。绘制时保持明亮清晰，完成后连续扩展并缩小贴合首页首屏尺寸。先显现「在库设备」、仓库选择、库存数字和登记入口，随后逐步开放其余顶栏控件。直接进入首页保持原首屏效果，不播放登录弧面动画。
- 登录窗口当前按首页视觉进行迭代，使用与首页同源的海军蓝、亮蓝、弧光和雾白背景，不再把页面切成左图右白两块。表单使用单层轻透冰蓝玻璃面、细亮边和柔和蓝色光晕，按钮沿用首页的蓝色渐变与胶囊形态。已确认的表单、错误提示、键盘焦点、密码显隐和连续 Logo 动效继续保留，具体样式等待本轮确认后固化。 登录状态的 SC 标志采用浅蓝、冰蓝和钢银渐变以贴合深蓝弧光，进入首页后仍沿用同一 Logo 实例，该配色等待本轮确认后固化。
- 首页现有海军蓝、亮蓝、冰蓝和雾白为迭代基准。配色变量集中在 `src/app/(original-home)/original-home-theme.css`。具体色值、字号、间距及控件样式按每轮确认的结果固化。
- 前端交付页面、主题、交互和业务入口，包括导航、按钮、表单、提交回调及界面状态。库存数字等预览内容使用演示数据。鉴权、权限、业务校验、真实库存操作、API 和数据持久化由主控负责。
