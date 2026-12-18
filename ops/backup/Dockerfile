FROM postgres:18-alpine
RUN apk add --no-cache aws-cli
COPY backup.sh /usr/local/bin/finance-backup
ENTRYPOINT ["sh", "/usr/local/bin/finance-backup"]
