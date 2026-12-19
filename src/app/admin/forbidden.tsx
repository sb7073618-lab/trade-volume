export default function AdminForbidden() {
  return (
    <main className="login-wrap">
      <section className="login-card">
        <h1>配置管理</h1>
        <p>当前 IP 不在后台允许访问的白名单内</p>
        <p>
          <a className="text-btn" href="/">
            返回展示页
          </a>
        </p>
      </section>
    </main>
  );
}
