import React from 'react';

interface FounderFooterProps {
  className?: string;
}

/**
 * Shared 3-line founder attribution footer placed in normal scroll flow.
 * Never included in print views, Word/PDF exports, exam content, or fullscreen exam-taking screens.
 */
export const FounderFooter: React.FC<FounderFooterProps> = ({ className = '' }) => {
  return (
    <footer className={`founder-footer no-print ${className}`.trim()}>
      <p>
        Tạo app và phát triển bởi <strong>PHAN QUỐC CƯỜNG</strong>
      </p>
      <p>Giáo viên trường THPT Đức Hòa, xã Đức Hòa, tỉnh Tây Ninh</p>
      <p>
        Số điện thoại:{' '}
        <a href="tel:0981931093">
          <strong>0981931093</strong>
        </a>
      </p>
    </footer>
  );
};
