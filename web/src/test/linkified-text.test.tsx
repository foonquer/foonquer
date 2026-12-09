import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LinkifiedText } from '../components/LinkifiedText';

describe('소개글 링크', () => {
  it('http(s)·www 주소만 링크로, 다른 글자와 javascript:는 그대로', () => {
    render(
      <p>
        <LinkifiedText text="블로그 www.blog.com/a, 인스타 https://instagram.com/mk) javascript:alert(1)" />
      </p>,
    );
    const links = screen.getAllByRole('link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      'https://www.blog.com/a',
      'https://instagram.com/mk',
    ]);
    expect(links[0]).toHaveAttribute('target', '_blank');
    expect(links[0].getAttribute('rel')).toContain('noopener');
    expect(screen.getByText(/javascript:alert\(1\)/)).toBeInTheDocument();
  });
});
