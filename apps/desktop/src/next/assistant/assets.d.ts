declare module "*.png" {
  const url: string;
  export default url;
}

declare module "*.html?raw" {
  const html: string;
  export default html;
}
