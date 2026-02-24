module.exports = {
  apps: [
    {
      name: "jully_server",
      script: "./server.js",
      log_date_format: "YYYY-MM-DD HH:mm Z",
      out_file: "./app_out.log",
      error_file: "./app_error.log",
      combine_logs: true,
    },
  ],
};
