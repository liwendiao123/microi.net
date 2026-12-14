export function isMailboxQuestion(question) {
    return /邮箱|邮件|收件箱|来信|电邮|e-?mails?/i.test(question)
        && /看看|查|有哪些|多少|几封|要回|待回|需.*回|未读|未回|重要|整理|汇总|收到了|列出|优先|未处理/.test(question)
        && !/怎么写|如何写|撰写|写一封|写个|模板|怎么配置/.test(question);
}
