// 作业区截图：DOM 原样交给浏览器重排，拍成 PNG。原理（modern-screenshot）：克隆节点 →
// 算好的样式写成内联 → 塞进 <svg><foreignObject> → 浏览器渲染成图片 → 画进 canvas。
// 可能对不上的只有克隆抓不到的东西（外部字体/图片本页没有；伪元素库会补；视口单位只在工具栏不在截图范围）。
// :hover 这类瞬时状态得自己躲——克隆抓的是「此刻算好的样式」，鼠标底下那张卡会带着悬停进图，
// 拍之前给 html 挂 .hw-capture-clean 停掉悬停和过渡（见 styles/index.scss），拍完撤掉。
// 选它而不是 html-to-image：后者克隆样式会把字号减 0.1px 致卡片高度/行位漂一两像素；
// 代价是懒加载脚本约 10KB gzip，只在第一次截图时下载。
// 写剪贴板必须趁用户手势有效期，渲染链路要尽量短：不嵌入字体，不抓外部资源。

// 页面底色：卡片本身不画底色，截图得自己铺一层
const FALLBACK_BACKGROUND = '#121212'

function pageBackground() {
  const app = document.querySelector('.v-application')
  const color = app ? getComputedStyle(app).backgroundColor : ''
  // 拿不到或透明色时用兜底色（主题换过也不至于给一张透明底图）
  if (!color || color === 'rgba(0, 0, 0, 0)' || color === 'transparent') {
    return FALLBACK_BACKGROUND
  }
  return color
}

// 把元素渲染成 PNG blob。元素自己的 margin 在屏幕上占着版面但截图库不会带上，按实际 margin 补一圈底色
export async function captureElement(element) {
  if (!element) throw new Error('没有找到要截图的内容')

  // 字体没加载完就拍，换行可能和屏幕上不一样
  if (document.fonts?.ready) await document.fonts.ready

  const { domToCanvas } = await import('modern-screenshot')
  const style = getComputedStyle(element)
  const margin = {
    top: parseFloat(style.marginTop) || 0,
    right: parseFloat(style.marginRight) || 0,
    bottom: parseFloat(style.marginBottom) || 0,
    left: parseFloat(style.marginLeft) || 0,
  }
  const backgroundColor = pageBackground()
  // 按屏幕像素密度出图；2 倍封顶，免得长图大到 canvas 存不下
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2)

  // pointer-events:none 让 :hover 立刻失效、过渡停住，克隆读到静止状态
  const root = document.documentElement
  root.classList.add('hw-capture-clean')
  // 逼一次样式计算，确保类生效后再克隆
  void element.offsetHeight
  let rendered
  try {
    rendered = await domToCanvas(element, {
      backgroundColor,
      // 本页没有网络字体：跳过字体嵌入
      font: false,
      scale: pixelRatio,
      // 长图兜底：超过这个边长就整体缩小，不设 canvas 建不出来会得到空白图
      maximumCanvasSize: 16000,
    })
  } finally {
    root.classList.remove('hw-capture-clean')
  }

  // 出图倍率按实际像素算（长图超上限时库会自动缩小）
  const cssWidth = element.getBoundingClientRect().width || element.clientWidth
  const scale = cssWidth ? rendered.width / cssWidth : pixelRatio
  const canvas = document.createElement('canvas')
  canvas.width = rendered.width + Math.round((margin.left + margin.right) * scale)
  canvas.height = rendered.height + Math.round((margin.top + margin.bottom) * scale)

  const context = canvas.getContext('2d')
  context.fillStyle = backgroundColor
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(rendered, Math.round(margin.left * scale), Math.round(margin.top * scale))

  return await new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('生成图片失败'))),
      'image/png',
    )
  })
}

// 给「日期 + 科目 + 作业全文」算稳定哈希，供「已截图」标记判等；
// FNV-1a 64 位 BigInt：同步、不需要 Secure Context，碰撞概率足够低
function fnv1a64(str) {
  let hash = 0xcbf29ce484222325n
  const prime = 0x100000001b3n
  for (let i = 0; i < str.length; i++) {
    hash ^= BigInt(str.charCodeAt(i))
    hash = (hash * prime) & 0xffffffffffffffffn
  }
  return hash.toString(16).padStart(16, '0')
}

// 展示板当前可见内容的规范串再哈希；items 是 sortedItems（与截图取景一致）
export function hashBoard(items, dateString) {
  const parts = [dateString]
  for (const item of items) {
    parts.push(item.key, (item.segments || []).map((s) => s.content).join('\n'))
  }
  return fnv1a64(parts.join('\u0000'))
}

// 把图片写进剪贴板。浏览器不支持或被权限拒绝时抛错，由调用方提示用户
export async function copyImageToClipboard(blob) {
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    throw new Error('当前浏览器不支持图片剪贴板，请使用新版 Chrome / Edge')
  }
  try {
    await navigator.clipboard.write([new ClipboardItem({ [blob.type || 'image/png']: blob })])
  } catch (error) {
    // 权限被拒、非安全上下文（http）这两类给用户一句能看懂的话；其余原样抛
    if (error?.name === 'NotAllowedError' || error?.name === 'SecurityError') {
      throw new Error('浏览器不允许写入剪贴板，请检查权限后重试')
    }
    throw error
  }
}
