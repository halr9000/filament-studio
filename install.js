module.exports = {
  run: [{
    method: "shell.run",
    params: {
      path: "app",
      message: ["npm ci --include=dev", "npm run build"]
    }
  }]
}
