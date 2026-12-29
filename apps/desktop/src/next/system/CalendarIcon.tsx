/** 日程的标记，和底栏的日历同一枚。023 在 home/icons.tsx 里有同名组件，合并后换成那个、删掉这个文件。 */
export function CalendarIcon({ size }: { size: number }) {
  return (
    <svg aria-hidden="true" className="flex-none" width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
      <rect x="7.1" y="2.6" width="2.2" height="4.6" rx="1.1" />
      <rect x="14.7" y="2.6" width="2.2" height="4.6" rx="1.1" />
      <path
        fillRule="evenodd"
        d="M6.6 4.9h10.8A3.4 3.4 0 0 1 20.8 8.3v9.3a3.4 3.4 0 0 1-3.4 3.4H6.6a3.4 3.4 0 0 1-3.4-3.4V8.3a3.4 3.4 0 0 1 3.4-3.4zM6 10.2a.8.8 0 0 0 0 1.6h12a.8.8 0 0 0 0-1.6z"
      />
    </svg>
  );
}
