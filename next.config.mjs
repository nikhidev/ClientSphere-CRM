export default {
  output:"standalone",devIndicators:false,
  async rewrites(){return [{source:"/api/:path*",destination:(process.env.CRM_API_URL ?? "http://127.0.0.1:43981")+"/api/:path*"}];}
};
