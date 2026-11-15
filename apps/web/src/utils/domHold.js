// 离场卡片即将脱离文档流（见 transitions.scss .v-list-leave-active），网格不再给它宽度、位置会重排，
// 淡出时看着像「往下挪一截再消失」。这里把位置和尺寸钉死，让它只在原地淡出。
// 只在 TransitionGroup 的 before-leave 里调用，el 就是即将离场的那张卡。
// 越界坐标按宿主滚动位置补回：offsetParent 不一定就是滚动容器
export function holdLeavingBox(el) {
  const box = el.getBoundingClientRect()
  const host = el.offsetParent
  if (host) {
    const hostBox = host.getBoundingClientRect()
    el.style.left = `${box.left - hostBox.left + host.scrollLeft}px`
    el.style.top = `${box.top - hostBox.top + host.scrollTop}px`
  }
  el.style.width = `${box.width}px`
  el.style.height = `${box.height}px`
}
