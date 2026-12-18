# Cloudflare Pages Functions + D1 访客统计后端

本目录提供与主页 3D 访客地球配套的免费后端（基于 **Cloudflare Pages Functions + D1 SQLite**，线上地址 `https://jiaqi-visitor-ingress.pages.dev`）。

- 利用 Cloudflare 边缘节点自带的 `request.cf` 按来访 IP 自动解析国家、城市、经纬度，无需任何第三方 GeoIP 收费服务；
- 仅允许来自 `https://screatorx.github.io` 的 `POST /visit` 写入请求，自动过滤常见爬虫，并对同一 IP 做 10 分钟去重；
- 公开接口 `GET /stats` 仅返回按城市聚合后的访问数据，不暴露访客 IP。

## 更新或重新部署

```powershell
cd C:\Users\Jiaqi\.gemini\antigravity\scratch\SCreatorX\visitor-worker
npx wrangler pages deploy public --project-name=jiaqi-visitor-ingress --branch=main
```

## 查看后台来访记录（含网段、城市与时间）

打开 Cloudflare 控制台 **Storage & databases → D1 SQL Database → `jiaqi-visitor-db` → Console**，执行：

```sql
SELECT visited_at, country_name, city, ip_prefix, referrer
FROM visit_logs
ORDER BY id DESC
LIMIT 50;
```
