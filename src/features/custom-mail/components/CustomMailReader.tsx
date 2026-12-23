import {
  ArrowLeft,
  ArrowUp,
  CircleAlert,
  CircleCheck,
  Clock3,
  LoaderCircle,
  Mail,
  Send,
} from 'lucide-react'
import { useRef, type ReactNode } from 'react'
import type { CustomMailMessage } from '../../../shared/api'
import { t } from '../../../shared/i18n'
import { parseICloudSender } from '../../../shared/mail/sender'
import { ICloudMessageBody } from '../../../shared/ui/mail-workspace/ICloudMessageBody'
import { MessageReaderToolbarTitle } from '../../../shared/ui/mail-workspace/MessageReaderToolbarTitle'
import { useMessageReaderScroll } from '../../../shared/ui/mail-workspace/hooks/useMessageReaderScroll'

export function CustomMailSpinner({ size = 17 }: { size?: number }) {
  return <LoaderCircle className="spin" size={size} aria-hidden="true" />
}

export function CustomMailEmpty({ icon, title, description, action }: {
  icon: ReactNode
  title: string
  description: string
  action?: ReactNode
}) {
  return <div className="icloud-empty"><span>{icon}</span><h3>{title}</h3><p>{description}</p>{action}</div>
}

export function CustomDeliveryStatus({ message }: { message: CustomMailMessage }) {
  const status = message.status || 'processing'
  const Icon = status === 'sent' ? CircleCheck : status === 'failed' ? CircleAlert : Clock3
  const label = status === 'sent' ? '已发送' : status === 'failed' ? '发送失败' : '排队中'
  return <span className={`linuxdo-delivery-status is-${status}`}>
    <Icon size={12} aria-hidden="true" />{t(label)}
  </span>
}

export function CustomMailReader({ message, folder, loading, remoteImagesEnabled, onBack, onReply }: {
  message: CustomMailMessage | null
  folder: 'inbox' | 'sent'
  loading: boolean
  remoteImagesEnabled: boolean
  onBack: () => void
  onReply?: () => void
}) {
  const readerRoot = useRef<HTMLDivElement>(null)
  const readerScroll = useMessageReaderScroll(loading ? '' : message?.id || '', readerRoot)
  const outgoing = folder === 'sent' || message?.direction === 'outgoing'
  if (loading) {
    return <div className="reader-state reader-state--loading" role="status">
      <CustomMailSpinner size={23} />{t(outgoing ? '正在读取已发送邮件…' : '正在从自定义邮箱服务器获取邮件…')}
    </div>
  }
  if (!message) {
    return <div className="reader-state reader-state--empty">
      <span className="reader-empty-symbol">{outgoing ? <Send size={29} /> : <Mail size={29} />}</span>
      <h2>{t(outgoing ? '选择一封已发送邮件' : '选择一封自定义邮箱邮件')}</h2>
    </div>
  }
  const sender = parseICloudSender(message.from)
  const senderLabel = outgoing
    ? message.to || t('未知收件人')
    : sender.name || sender.address || t('未知发件人')
  const subject = message.subject || t('无主题')
  return (
    <article className="icloud-reader">
      <header className="reader-toolbar">
        <button className="icon-button mobile-back" type="button" onClick={onBack}
          aria-label={t('返回邮件列表')}><ArrowLeft size={18} /></button>
        <MessageReaderToolbarTitle key={message.id}
          detailsLabel={t(outgoing ? '已发送邮件' : '自定义邮箱邮件')}
          scrollTopLabel={t('回到顶部')} subject={subject}
          subjectPinned={readerScroll.subjectPinned} onScrollTop={readerScroll.scrollToTop} />
        {outgoing ? <CustomDeliveryStatus message={message} />
          : <span className="icloud-source-badge is-imap">{t('打开后同步已读')}</span>}
      </header>
      <div ref={readerRoot} className="reader-content icloud-reader-content">
        <div className="icloud-reader-inner">
          <div className="icloud-reader-heading">
            <h1 ref={readerScroll.subjectHeading}>{subject}</h1>
            <div className="icloud-reader-sender">
              <span>{senderLabel.slice(0, 1).toUpperCase()}</span>
              <p><strong>{senderLabel}</strong>
                {outgoing
                  ? <small>{t('发件：{address}', { address: message.from })}</small>
                  : sender.name && sender.address
                    ? <small title={sender.address}>{`<${sender.address}>`}</small>
                    : null}
                {!outgoing && message.to && <small>{t('收件：{address}', { address: message.to })}</small>}
              </p>
              {message.date && <time>{new Date(message.date).toLocaleString()}</time>}
            </div>
          </div>
          {outgoing && message.status === 'failed' && message.processingError
            && <p className="linuxdo-sent-error" role="status">
              <CircleAlert size={16} aria-hidden="true" />
              <span><strong>{t('发送失败')}</strong><small>{message.processingError}</small></span>
            </p>}
          <div className="icloud-reader-body">
            <ICloudMessageBody message={message} remoteImagesEnabled={remoteImagesEnabled} />
          </div>
          {onReply && <div className="icloud-reader-actions">
            <button className="button button--secondary" type="button" onClick={onReply}>
              {t('回复')}
            </button>
          </div>}
        </div>
      </div>
      <button className={`reader-scroll-top${readerScroll.subjectPinned ? ' is-visible' : ''}`}
        type="button" onClick={readerScroll.scrollToTop} aria-label={t('回到顶部')}
        aria-hidden={!readerScroll.subjectPinned} data-tooltip={t('回到顶部')}
        tabIndex={readerScroll.subjectPinned ? 0 : -1}>
        <ArrowUp size={19} aria-hidden="true" />
      </button>
    </article>
  )
}
