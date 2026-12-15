# 旧版前端说明

此目录保留了使用 [`create-next-app`](https://github.com/vercel/next.js/tree/canary/packages/create-next-app) 创建的旧版 [Next.js](https://nextjs.org/) 项目，仅供参考，不参与当前应用的构建。当前前端的开发与构建说明见 [MeshLink Web 文档](../README.md)。以下内容为旧版项目的说明。

## 开始使用

在旧版项目环境中启动开发服务器：

```bash
npm run dev
# 或
yarn dev
# 或
pnpm dev
# 或
bun dev
```

在浏览器中打开 [http://localhost:3000](http://localhost:3000) 查看页面。

修改 `pages/index.tsx` 即可编辑页面，保存文件后页面会自动更新。

可通过 [http://localhost:3000/api/hello](http://localhost:3000/api/hello) 访问 [API 路由](https://nextjs.org/docs/api-routes/introduction)，对应接口可在 `pages/api/hello.ts` 中修改。

`pages/api` 目录映射到 `/api/*`，其中的文件会被视为 [API 路由](https://nextjs.org/docs/api-routes/introduction)，不作为 React 页面处理。

旧版项目使用 [`next/font`](https://nextjs.org/docs/basic-features/font-optimization) 自动优化并加载 Google Fonts 中的 Inter 字体。

## 延伸阅读

了解 Next.js 可参考以下资源：

- [Next.js 文档](https://nextjs.org/docs)：了解 Next.js 的功能与 API。
- [学习 Next.js](https://nextjs.org/learn)：交互式 Next.js 教程。

也可访问 [Next.js GitHub 仓库](https://github.com/vercel/next.js/)，提交反馈或参与贡献。

## 部署到 Vercel

旧版 Next.js 应用可部署到 Next.js 团队提供的 [Vercel 平台](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme)。

具体步骤见 [Next.js 部署文档](https://nextjs.org/docs/deployment)。
