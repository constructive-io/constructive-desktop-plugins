import { Component, createElement, type ReactNode } from 'react';

// Keeps one pane's failure inside that pane. A pane that throws while
// rendering shows the error where its content was; the other panes, the
// layout and the command bar carry on.
export class PaneBoundary extends Component<
  { title: string; children?: ReactNode },
  { error: unknown }
> {
  state: { error: unknown } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error: error ?? new Error('Unknown error') };
  }

  render() {
    const { error } = this.state;
    if (error === null) return this.props.children;
    const message = error instanceof Error ? error.message : String(error);
    return createElement(
      'div',
      {
        role: 'alert',
        className: 'flex flex-col items-start gap-2 p-3 text-xs',
      },
      createElement(
        'p',
        { className: 'font-medium text-destructive' },
        `${this.props.title} hit an error.`
      ),
      message
        ? createElement(
            'pre',
            {
              className:
                'max-h-32 w-full overflow-auto whitespace-pre-wrap text-muted-foreground',
            },
            message
          )
        : null,
      createElement(
        'button',
        {
          type: 'button',
          className:
            'rounded border border-border px-2 py-1 text-foreground hover:bg-muted',
          onClick: () => this.setState({ error: null }),
        },
        'Try again'
      )
    );
  }
}
