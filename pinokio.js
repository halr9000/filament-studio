module.exports = {
  version: "7.0",
  menu: async (_kernel, info) => {
    const actions = [
      { text: "Installing", icon: "fa-solid fa-plug", href: "install.js" },
      { text: "Updating", icon: "fa-solid fa-arrows-rotate", href: "update.js" },
      { text: "Resetting", icon: "fa-solid fa-rotate-left", href: "reset.js" }
    ]
    const active = actions.find(action => info.running(action.href))
    if (active) return [{ ...active, default: true }]

    if (info.running("start.js")) {
      const url = info.local("start.js")?.url
      const terminal = { text: "Terminal", icon: "fa-solid fa-terminal", href: "start.js" }
      return url ? [
        { default: true, text: "Open Studio", icon: "fa-solid fa-arrow-up-right-from-square", href: url },
        terminal
      ] : [{ ...terminal, default: true }]
    }

    const install = { text: "Install", icon: "fa-solid fa-plug", href: "install.js" }
    if (!info.exists("app/node_modules/tsx/package.json") || !info.exists("app/dist/index.html")) {
      return [{ ...install, default: true }]
    }
    return [
      { default: true, text: "Start", icon: "fa-solid fa-play", href: "start.js" },
      { text: "Update", icon: "fa-solid fa-arrows-rotate", href: "update.js" },
      install,
      { text: "Reset dependencies", icon: "fa-solid fa-rotate-left", href: "reset.js", confirm: "Remove installed dependencies and the built interface? Saved artwork and projects are kept." }
    ]
  }
}
