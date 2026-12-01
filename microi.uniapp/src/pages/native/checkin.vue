<template>
  <view class="checkin-page" :style="mciTokenStyle" @tap="closeDropdowns">
    <view class="page-header mci-safe-top">
      <view class="nav-row mci-safe-nav-row">
        <view class="nav-icon" @tap="goBack"><text>‹</text></view>
        <text class="nav-title">拜访打卡</text>
        <view class="nav-record" @tap="openRecords">记录</view>
      </view>
    </view>

    <scroll-view class="page-scroll" scroll-y>
      <view class="content">
        <view class="time-panel">
          <text class="current-time">{{ currentTime }}</text>
          <text class="time-note">{{ statisticsLoading ? '正在读取今日打卡…' : `今日共打卡 ${todayCount} 次` }}</text>
          <view v-if="statisticsLoading" class="checkin-statistics-skeleton" aria-busy="true" />
          <view v-else-if="todayCheckinRecords.length" class="checkin-time-group">
            <text class="checkin-time-title">今日打卡时间</text>
            <scroll-view class="checkin-time-scroll" scroll-x enable-flex>
              <view class="checkin-time-list">
                <view v-for="(record, index) in todayCheckinRecords" :key="record.id || `${record.time}-${index}`"
                  class="checkin-time-chip" :class="{ 'checkin-time-chip--clickable': record.id }"
                  hover-class="checkin-time-chip--pressed" @tap="openCheckinDetail(record)">
                  <view class="checkin-time-dot"></view>
                  <text>{{ checkinTimeLabel(record.time) }}</text>
                  <text v-if="record.id" class="checkin-time-arrow">›</text>
                </view>
              </view>
            </scroll-view>
          </view>
          <text v-else class="checkin-time-empty">今日暂无打卡记录</text>
        </view>

        <view class="section">
          <view class="section-heading">
            <text class="section-title">现场位置</text>
            <view class="text-action" @tap="chooseLocation">重新定位</view>
          </view>
          <view class="map-wrap" @tap="chooseLocation">
            <map
              class="map-view"
              :latitude="mapViewport.latitude"
              :longitude="mapViewport.longitude"
              :scale="mapViewport.scale"
              :markers="markers"
              :enable-zoom="true"
            />
          </view>
          <view class="address-row">
            <text class="address-text">{{ location.address || addressStatusText }}</text>
            <view v-if="addressStatus === 'failed'" class="text-action address-retry" @tap.stop="resolveCheckinAddress">
              重试地址解析
            </view>
          </view>
        </view>

        <view class="section form-section">
          <mci-visit-target-fields ref="targetFields" v-model:target-type="form.targetType"
            v-model:target-name="form.name" v-model:target-id="targetId" query-scope="checkin" />
          <view class="field field--textarea">
            <view class="field-heading">
              <text class="field-label">现场备注</text>
            </view>
            <view class="field-textarea-wrap">
              <textarea v-model="form.remark" class="field-textarea" maxlength="500" placeholder="记录本次拜访或现场服务情况" />
              <text class="field-count">{{ form.remark.length }}/500</text>
            </view>
          </view>
        </view>

        <view class="section">
          <view class="section-heading">
            <view>
              <text class="section-title">现场照片</text>
              <text class="section-subtitle">最多 6 张，默认添加时间与位置水印</text>
            </view>
            <view class="text-action" @tap="chooseFromAlbum">从相册选择</view>
          </view>
          <view class="photo-grid">
            <view v-for="(photo, index) in photos" :key="photo.clientId" class="photo-item">
              <image :src="photo.path" mode="aspectFill" @tap="previewPhoto(index)" />
              <view v-if="photo.uploadState !== 'passed'" class="photo-upload-status" @tap.stop>
                <view v-if="['queued', 'uploading', 'checking'].includes(photo.uploadState)" class="photo-upload-spinner"></view>
                <text>{{ photoUploadStatusText(photo) }}</text>
                <text v-if="isPhotoUploadFailed(photo)" class="photo-retry" @tap.stop="retryPhoto(photo.clientId)">重试</text>
                <text v-if="photo.uploadState === 'checking' && !photo.reviewPollingId" class="photo-retry" @tap.stop="retryPhoto(photo.clientId)">刷新审核结果</text>
              </view>
              <view class="photo-remove" @tap.stop="removePhoto(index)"><text>×</text></view>
            </view>
            <view v-if="photos.length < 6" class="photo-add" @tap="openWatermarkCamera">
              <image src="/static/xjy/watermarkCamera/camera.png" mode="aspectFit" />
              <text>水印拍照</text>
            </view>
          </view>
          <text v-if="photoUploadSummary" class="photo-upload-summary">{{ photoUploadSummary }}</text>
        </view>

        <view class="privacy-note">
          <view class="privacy-mark"></view>
          <text>定位与照片只用于本次业务打卡和服务留痕。</text>
        </view>
      </view>
    </scroll-view>

    <view class="submit-bar">
      <button class="submit-button" :loading="submitting" :disabled="submitting" @tap="submit">
        <view v-if="!submitting" class="submit-check-icon"><text>✓</text></view>
        <text>{{ submitButtonText }}</text>
      </button>
    </view>
    <mci-ai-launcher />
  </view>
</template>

<script>
import { buildFriendShare, buildTimelineShare } from '@/utils/share.js'
import { themeMixin } from '@/utils/theme.js'
import { V8, getToken, getUser, getVerifiedCurrentUser } from '@/utils/request.js'
import { callApiEngine, openForm, openLowCodeMenu } from '@/platform/business-runtime.js'
import { mapPickerCenter, normalizeChosenLocation, requestMapPosition, reverseGeocode, validMapCoordinates } from '@/platform/location.js'
import { requestVisitCheckinPosition } from '@/tenants/xjy/checkin-location.js'
import {
  checkinDetailFormOptions,
  checkinTimeLabel,
  normalizeCheckinStatistics
} from './utils/checkin-statistics.mjs'
import {
  checkinPhotoUploadStatusText,
  createCheckinPhoto,
  getUploadedCheckinPhotoData,
  queuedCheckinPhotos,
  updateCheckinPhotoUploadState
} from './utils/checkin-photo-upload.mjs'
import { updateTask } from '@/utils/xjy-task.js'
import MciVisitTargetFields from '@/components/mci-visit-target-fields/mci-visit-target-fields.vue'

const AMAP_REVERSE_GEOCODE_ENGINE = 'xjy-amap-regeo'
const MAP_OVERVIEW = { latitude: 35, longitude: 104, scale: 4 }
const RECENT_LOCATION_TTL_MS = 2 * 60 * 1000
let recentDeviceLocation = null

export default {
  onShareAppMessage() { return buildFriendShare(this, 'pages/native/checkin') },
  onShareTimeline() { return buildTimelineShare(this, 'pages/native/checkin') },
  components: { MciVisitTargetFields },
  mixins: [themeMixin],
  data() {
    return {
      statusBarHeight: 0,
      timer: null,
      currentTime: '',
      todayCount: 0,
      todayCheckinRecords: [],
      statisticsLoading: true,
      locating: false,
      locationRevision: 0,
      locationPreview: null,
      recentMapCenter: null,
      addressStatus: 'idle',
      submitting: false,
      photoSequence: 0,
      photoUploadPromise: null,
      photoUploadActive: true,
      location: { latitude: 0, longitude: 0, address: '' },
      photos: [],
      form: { targetType: '客户', name: '', remark: '' },
      taskId: '',
      targetId: '',
      returnToFollowup: false
    }
  },
  computed: {
    hasCheckinCoordinates() {
      return validMapCoordinates(this.location.latitude, this.location.longitude)
    },
    mapPosition() {
      return this.locationPreview || this.location
    },
    mapViewport() {
      if (this.locationPreview || this.hasCheckinCoordinates) {
        const { latitude, longitude } = this.mapPosition
        return { latitude, longitude, scale: 16 }
      }
      return this.recentMapCenter || MAP_OVERVIEW
    },
    addressStatusText() {
      if (this.locationPreview) return '已显示大致位置，正在确认现场位置…'
      if (this.locating && this.recentMapCenter) return '地图显示上次位置，正在获取现场位置…'
      if (this.locating && !this.hasCheckinCoordinates) return '地图显示区域概览，正在获取现场位置…'
      if (this.locating) return '正在获取现场位置…'
      if (this.addressStatus === 'loading') return '正在解析现场地址…'
      if (this.addressStatus === 'failed') return '现场地址解析失败'
      if (this.recentMapCenter) return '地图显示上次位置，尚未获取现场位置'
      return '尚未选择打卡地址'
    },
    markers() {
      if (!this.hasCheckinCoordinates && !this.locationPreview) return []
      const { latitude, longitude } = this.mapPosition
      return [{ id: 1, latitude, longitude, iconPath: '/static/xjy/map.png', width: 28, height: 36 }]
    },
    hasPhotoUploading() {
      return this.photos.some((photo) => ['queued', 'uploading', 'checking'].includes(photo.uploadState))
    },
    photoUploadSummary() {
      const failed = this.photos.filter((photo) => this.isPhotoUploadFailed(photo)).length
      if (failed) return `${failed} 张照片上传失败，可点击照片重试`
      const pending = this.photos.filter((photo) => ['queued', 'uploading', 'checking'].includes(photo.uploadState)).length
      if (pending) return `${pending} 张照片正在后台上传，您可以继续填写其它信息`
      return this.photos.length ? '现场照片已上传完成' : ''
    },
    submitButtonText() {
      if (!this.submitting) return '确认打卡'
      return this.hasPhotoUploading ? '正在等待照片上传' : '正在提交'
    },
    checkinLocationNotice() {
      if (this.locating) return '正在获取现场位置，请稍候'
      if (this.addressStatus === 'loading') return '正在解析现场地址，请稍候'
      if (this.hasCheckinCoordinates && this.location.address) return ''
      return '请先获取现场位置'
    }
  },
  onLoad(options) {
    try {
      const info = uni.getWindowInfo()
      this.statusBarHeight = info.statusBarHeight || 0
    } catch (e) {
      try { this.statusBarHeight = uni.getSystemInfoSync().statusBarHeight || 0 } catch (error) {}
    }
    const visitTarget = options.customer || options.name
    if (visitTarget) this.form.name = decodeURIComponent(visitTarget)
    this.taskId = decodeURIComponent(options.taskId || '')
    this.form.targetType = decodeURIComponent(options.targetType || '客户')
    this.targetId = this.form.targetType === '客户' ? decodeURIComponent(options.customerId || '') : ''
    this.returnToFollowup = String(options.returnToFollowup || '0') === '1'
    const sessionToken = getToken()
    const userId = getUser()?.Id
    if (sessionToken && recentDeviceLocation?.sessionToken === sessionToken &&
      recentDeviceLocation.userId === userId && Date.now() < recentDeviceLocation.expiresAt) {
      this.recentMapCenter = recentDeviceLocation.center
    } else {
      recentDeviceLocation = null
    }
    this.updateTime()
    this.timer = setInterval(this.updateTime, 1000)
    this.initializePage(options.locationRequest)
  },
  onUnload() {
    this.photoUploadActive = false
    this.locationRevision += 1
    if (this.timer) clearInterval(this.timer)
  },
  methods: {
    initializePage(preparationId) {
      this.chooseLocation(false, preparationId)
      this.loadTodayStatistics()
    },
    updateTime() {
      const now = new Date()
      const pad = (value) => String(value).padStart(2, '0')
      this.currentTime = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`
    },
    checkinTimeLabel,
    async loadTodayStatistics() {
      try {
        const result = await callApiEngine('sign_statistics', {})
        const statistics = normalizeCheckinStatistics(result)
        this.todayCount = statistics.count
        this.todayCheckinRecords = statistics.records
      } catch (e) {} finally {
        this.statisticsLoading = false
      }
    },
    openCheckinDetail(record) {
      const options = checkinDetailFormOptions(record)
      if (options) openForm(options)
    },
    requestChosenCheckinLocation() {
      return new Promise((resolve, reject) => {
        uni.chooseLocation({
          ...mapPickerCenter(this.location.latitude, this.location.longitude),
          success: resolve,
          fail: reject
        })
      })
    },
    async resolveCheckinAddress() {
      if (!this.hasCheckinCoordinates || this.location.address || this.addressStatus === 'loading') return
      const revision = this.locationRevision
      const { longitude, latitude } = this.location
      this.addressStatus = 'loading'
      try {
        const geocode = await reverseGeocode(longitude, latitude, {
          apiEngineKey: AMAP_REVERSE_GEOCODE_ENGINE
        })
        if (revision !== this.locationRevision) return
        this.location.address = geocode.address
        this.addressStatus = 'idle'
      } catch (error) {
        if (revision === this.locationRevision) this.addressStatus = 'failed'
      }
    },
    async chooseLocation(showPicker = true, preparationId) {
      if (this.locating || this.submitting) return
      const revision = this.locationRevision
      const sessionToken = getToken()
      const userId = sessionToken ? getUser()?.Id : null
      const isCurrent = () => revision === this.locationRevision &&
        (!sessionToken || (sessionToken === getToken() && userId === getUser()?.Id))
      this.locating = true
      let location
      try {
        let source
        if (showPicker && typeof uni.chooseLocation === 'function') {
          try {
            source = await this.requestChosenCheckinLocation()
          } catch (error) {
            const message = String(error && error.errMsg || error && error.message || '')
            if (!isCurrent() || /cancel/i.test(message)) return
            source = await requestMapPosition(options => uni.getLocation(options))
          }
        } else {
          source = await requestVisitCheckinPosition({
            preparationId,
            isCurrent,
            onPreview: (position) => {
              if (!this.hasCheckinCoordinates) this.locationPreview = mapPickerCenter(position.latitude, position.longitude)
            }
          })
        }
        if (!isCurrent()) return
        location = normalizeChosenLocation(source)
        if (!validMapCoordinates(location.latitude, location.longitude)) throw new Error('定位坐标无效')
      } catch (error) {
        if (!isCurrent()) return
        uni.showToast({
          title: showPicker ? '位置选择失败' : '无法获取现场位置，请重试',
          icon: 'none'
        })
        return
      } finally {
        if (revision === this.locationRevision) {
          this.locating = false
          this.locationPreview = null
        }
      }
      const selectedRevision = ++this.locationRevision
      this.location = location
      this.recentMapCenter = null
      if (!showPicker && sessionToken && userId) {
        // 地图可复用同一会话的短时坐标。提交始终读取本次请求单独确认的现场位置。
        recentDeviceLocation = {
          sessionToken, userId, center: this.mapViewport, expiresAt: Date.now() + RECENT_LOCATION_TTL_MS
        }
      }
      this.addressStatus = 'idle'
      if (!location.address) await this.resolveCheckinAddress()
      if (showPicker && selectedRevision === this.locationRevision && this.location.address) {
        uni.showToast({ title: '签到地点已更新', icon: 'success' })
      }
    },
    closeDropdowns() {
      if (this.$refs.targetFields) this.$refs.targetFields.closeOptions()
    },
    openWatermarkCamera() {
      if (this.submitting) return
      if (this.photos.length >= 6) return
      if (this.checkinLocationNotice) {
        uni.showToast({ title: this.checkinLocationNotice, icon: 'none' })
        return
      }
      const query = [
        `customer=${encodeURIComponent(this.form.name || '')}`,
        `address=${encodeURIComponent(this.location.address || '')}`,
        `latitude=${encodeURIComponent(this.location.latitude || '')}`,
        `longitude=${encodeURIComponent(this.location.longitude || '')}`
      ].join('&')
      uni.navigateTo({
        url: `/pages/native/watermark-camera?${query}`,
        success: (result) => {
          if (!result.eventChannel) return
          result.eventChannel.on('watermarkCaptured', (data) => {
            if (!data || !data.path) return
            this.addPhotosAndUpload([{ path: data.path, size: Number(data.size || 0), watermarked: true }])
          })
        }
      })
    },
    chooseFromAlbum() {
      if (this.submitting) return
      const count = 6 - this.photos.length
      if (count <= 0) return
      const success = (files) => this.addPhotosAndUpload(files)
      if (uni.chooseMedia) {
        uni.chooseMedia({ count, mediaType: ['image'], sourceType: ['album'], success: (res) => success(res.tempFiles || []) })
      } else {
        uni.chooseImage({
          count,
          sourceType: ['album'],
          success: (res) => success((res.tempFiles && res.tempFiles.length)
            ? res.tempFiles
            : (res.tempFilePaths || []).map((path) => ({ path })))
        })
      }
    },
    addPhotosAndUpload(files) {
      if (this.submitting) return
      const capacity = Math.max(0, 6 - this.photos.length)
      const additions = (files || []).slice(0, capacity).map((file) => createCheckinPhoto(file, {
        clientId: `checkin-photo-${Date.now()}-${++this.photoSequence}`,
        watermarked: file && file.watermarked === true
      })).filter((photo) => photo.path)
      if (!additions.length) return
      this.photos = [...this.photos, ...additions]
      // 选择完成即后台预上传；提交只复用 uploadedData，不再重复上传成功照片。
      this.startPhotoUpload().catch((error) => {
        console.error('拜访打卡照片预上传异常', error)
      })
    },
    removePhoto(index) {
      if (this.submitting) return
      this.photos.splice(index, 1)
    },
    previewPhoto(index) {
      uni.previewImage({ current: index, urls: this.photos.map((item) => item.path) })
    },
    photoUploadStatusText(photo) {
      return checkinPhotoUploadStatusText(photo)
    },
    isPhotoUploadFailed(photo) {
      return ['error', 'rejected', 'timeout', 'cancelled'].includes(photo && photo.uploadState)
    },
    retryPhoto(clientId) {
      if (this.submitting) return
      const photo = this.photos.find((item) => item.clientId === clientId)
      if (!photo) return
      if (photo.uploadState === 'checking' && photo.uploadedData?.ContentSecurityReviewId) {
        return this.monitorPhotoReviews([photo])
      }
      updateCheckinPhotoUploadState(photo, 'queued')
      photo.uploadedData = null
      this.startPhotoUpload().catch((error) => {
        console.error('拜访打卡照片重试异常', error)
      })
    },
    async startPhotoUpload() {
      if (this.photoUploadPromise) return this.photoUploadPromise
      const uploadPromise = this.drainPhotoUploadQueue()
      this.photoUploadPromise = uploadPromise
      try {
        return await uploadPromise
      } finally {
        if (this.photoUploadPromise === uploadPromise) this.photoUploadPromise = null
      }
    },
    async drainPhotoUploadQueue() {
      while (this.photoUploadActive) {
        const batch = queuedCheckinPhotos(this.photos)
        if (!batch.length) return
        batch.forEach((photo) => updateCheckinPhotoUploadState(photo, 'uploading'))
        let outcomes = []
        try {
          outcomes = await V8.uploadFiles(batch.map((photo) => ({
            filePath: photo.path,
            file: photo.sourceFile || photo,
            clientId: photo.clientId
          })), {
            path: 'xjy/checkin',
            preview: true,
            multiple: true,
            concurrency: 2,
            deferContentSecurityReview: true,
            clientCompress: true,
            resolveUrl: false,
            isItemCancelled: (index) => {
              const source = batch[index]
              return !this.photoUploadActive || !source || !this.photos.some((photo) => photo.clientId === source.clientId)
            },
            onItemChange: ({ Index, Status, Result, Error }) => {
              const source = batch[Index]
              if (!source) return
              const photo = this.photos.find((item) => item.clientId === source.clientId)
              if (!photo) return
              updateCheckinPhotoUploadState(photo, Status, {
                data: Result && Result.Data,
                error: Error
              })
            }
          })
        } catch (error) {
          console.error('拜访打卡批量上传失败', error)
          batch.forEach((source) => {
            const photo = this.photos.find((item) => item.clientId === source.clientId)
            if (photo) updateCheckinPhotoUploadState(photo, 'error', { error })
          })
        }

        let failedCount = 0
        batch.forEach((source, index) => {
          const photo = this.photos.find((item) => item.clientId === source.clientId)
          if (!photo) return
          const outcome = outcomes[index]
          if (outcome && Number(outcome.Code) === 1 && outcome.Data) {
            updateCheckinPhotoUploadState(photo,
              outcome.Data.ContentSecurityStatus === 'Pending' ? 'checking' : 'passed',
              { data: outcome.Data })
            return
          }
          if (!this.isPhotoUploadFailed(photo)) {
            updateCheckinPhotoUploadState(photo, 'error', { error: outcome && outcome.Error })
          }
          failedCount += 1
        })
        if (failedCount) {
          uni.showToast({ title: `${failedCount} 张照片上传失败，请点击重试`, icon: 'none' })
        }
        // 文件传输完成后继续查询审核；只有通过后才能提交打卡。
        this.monitorPhotoReviews(batch)
      }
    },
    async monitorPhotoReviews(batch) {
      const reviews = batch.map((source) => this.photos.find((photo) => photo.clientId === source.clientId))
        .filter((photo) => photo && photo.uploadState === 'checking' && photo.uploadedData && photo.uploadedData.ContentSecurityReviewId &&
          photo.reviewPollingId !== String(photo.uploadedData.ContentSecurityReviewId))
        .map((photo) => ({ clientId: photo.clientId, reviewId: String(photo.uploadedData.ContentSecurityReviewId) }))
      if (!reviews.length || !this.photoUploadActive) return
      const currentPhoto = (review) => this.photos.find((photo) => photo.clientId === review.clientId &&
        photo.uploadState === 'checking' && photo.uploadedData &&
        String(photo.uploadedData.ContentSecurityReviewId) === review.reviewId)
      reviews.forEach((review) => { currentPhoto(review).reviewPollingId = review.reviewId })
      try {
        const response = await V8.waitForContentSecurityBatch(reviews.map((review) => review.reviewId), {
          deferContentSecurityReview: true,
          isCancelled: () => !this.photoUploadActive,
          isReviewCancelled: (reviewId) => !reviews.some((review) => review.reviewId === reviewId && currentPhoto(review))
        })
        if (!this.photoUploadActive) return
        const statuses = new Map((response.Items || []).map((item) => [String(item.ReviewId), String(item.Status)]))
        for (const review of reviews) {
          // 删除或重试可能保留同一个 clientId；还必须核对审核 Id，拒绝旧请求回写新照片。
          const photo = currentPhoto(review)
          if (!photo) continue
          const returned = statuses.get(review.reviewId)
          if (returned === 'Pending') continue
          const status = ['Passed', 'Rejected', 'Error', 'Timeout'].includes(returned) ? returned : 'Error'
          updateCheckinPhotoUploadState(photo, status, {
            data: { ...photo.uploadedData, ContentSecurityStatus: status },
            error: { Msg: status === 'Rejected' ? '照片未通过安全检测，请替换后重试' : '照片安全检测未完成，请重试' }
          })
        }
      } catch (error) {
        if (!this.photoUploadActive || (error && error.Cancelled)) return
        for (const review of reviews) {
          const photo = currentPhoto(review)
          if (photo) updateCheckinPhotoUploadState(photo, 'error', { error })
        }
      } finally {
        for (const review of reviews) {
          const photo = this.photos.find((item) => item.clientId === review.clientId)
          if (photo && photo.reviewPollingId === review.reviewId) photo.reviewPollingId = ''
        }
      }
    },
    async ensurePhotoUploadsReady() {
      await this.startPhotoUpload()
      return getUploadedCheckinPhotoData(this.photos)
    },
    async submit() {
      if (this.submitting) return
      if (this.checkinLocationNotice) {
        uni.showToast({ title: this.checkinLocationNotice, icon: 'none' })
        return
      }
      this.submitting = true
      try {
        const user = await getVerifiedCurrentUser()
        const uploaded = await this.ensurePhotoUploadsReady()
        const result = await V8.FormEngine.AddFormData('Diy_location', {
          BaifangDXLX: this.form.targetType,
          BaifangDX: this.form.name.trim(),
          DakaDD: this.location.address,
          DakaDD_Lng: Number(this.location.longitude),
          DakaDD_Lat: Number(this.location.latitude),
          Beizhu: this.form.remark.trim(),
          Tupian: uploaded.length ? JSON.stringify(uploaded) : '',
          TenantName: user.TenantName || '',
          TenantId: user.TenantId || '',
          DakaR: String(user.Name || user.Account).trim(),
          DakaSJ: this.currentTime,
          KehuID: this.form.targetType === '客户' ? this.targetId : '',
          ShouhouDDID: this.taskId || ''
        })
        if (!result || result.Code !== 1) throw new Error((result && result.Msg) || '打卡提交失败')
        if (this.taskId) await updateTask(this.taskId, { ShangmenSJ: this.currentTime })
        this.todayCount += 1
        const checkinId = String(result.Data?.Id || (typeof result.Data === 'string' ? result.Data : ''))
        this.todayCheckinRecords = [
          { id: checkinId, time: this.currentTime },
          ...this.todayCheckinRecords
        ]
        if (this.returnToFollowup && typeof this.getOpenerEventChannel === 'function') {
          // 回传仅用于通知来源页，不能让事件通道异常把已成功落库的打卡误报为失败。
          try {
            const eventChannel = this.getOpenerEventChannel()
            if (eventChannel && typeof eventChannel.emit === 'function') {
              eventChannel.emit('checkinSuccess', {
                id: result.Data?.Id || (typeof result.Data === 'string' ? result.Data : ''),
                customerId: this.form.targetType === '客户' ? this.targetId : '',
                customerName: this.form.name.trim(),
                time: this.currentTime
              })
            }
          } catch (error) {}
        }
        uni.showToast({ title: '打卡成功', icon: 'success' })
        setTimeout(() => this.goBack(), 700)
      } catch (error) {
        uni.showToast({ title: error.message || error.Msg || '打卡提交失败', icon: 'none' })
      } finally {
        this.submitting = false
      }
    },
    openRecords() {
      openLowCodeMenu({ key: 'attendanceRecords', title: '打卡记录', table: 'Diy_location', menuAliases: ['打卡记录', '拜访打卡', '打卡'] })
    },
    goBack() {
      uni.navigateBack({ fail: () => uni.switchTab({ url: '/pages/workspace/index' }) })
    }
  }
}
</script>

<style lang="scss" scoped>
.checkin-page { height: 100vh; overflow: hidden; background: #f4f8fa; color: #18313d; }
.page-header { background: #fff; border-bottom: 1rpx solid #e2ecef; }
.nav-row { display: grid; grid-template-columns: 72rpx 1fr 72rpx; align-items: center; min-height: 88rpx; padding: 0 calc(20rpx + var(--mci-capsule-right)) 0 20rpx; }
.nav-icon { display: flex; align-items: center; justify-content: center; width: 64rpx; height: 64rpx; border-radius: 50%; font-size: 44rpx; }
.nav-title { text-align: center; font-size: 32rpx; font-weight: 650; }
.nav-record {
  justify-self: start;
  min-width: 64rpx;
  padding: 16rpx 12rpx;
  color: #0b86d4;
  text-align: center;
  font-size: 24rpx;
}
.page-scroll { height: calc(100vh - 178rpx - var(--mci-safe-top) - var(--mci-safe-bottom)); }
.content { padding: 22rpx 24rpx 160rpx; }
.time-panel { position: relative; display: flex; flex-direction: column; padding: 28rpx; border-radius: 16rpx; overflow: hidden; background: linear-gradient(120deg, #0b86d4, #12a6b3 65%, #31af81); color: #fff; box-shadow: 0 10rpx 28rpx rgba(11, 134, 212, 0.16); }
.current-time { position: relative; font-size: 37rpx; font-weight: 700; }
.time-note { position: relative; margin-top: 8rpx; color: rgba(255, 255, 255, 0.78); font-size: 23rpx; }
.checkin-statistics-skeleton { width: 44%; height: 22rpx; margin-top: 34rpx; border-radius: 6rpx; background: rgba(255, 255, 255, 0.16); }
.checkin-time-group { position: relative; margin-top: 20rpx; padding-top: 16rpx; border-top: 1rpx solid rgba(255, 255, 255, 0.2); }
.checkin-time-title { display: block; margin-bottom: 12rpx; color: rgba(255, 255, 255, 0.78); font-size: 21rpx; }
.checkin-time-scroll { width: 100%; white-space: nowrap; }
.checkin-time-list { display: inline-flex; gap: 12rpx; padding-right: 8rpx; }
.checkin-time-chip { display: inline-flex; align-items: center; gap: 8rpx; padding: 9rpx 14rpx; border: 1rpx solid rgba(255, 255, 255, 0.26); border-radius: 999rpx; background: rgba(255, 255, 255, 0.13); color: #fff; font-size: 22rpx; }
.checkin-time-chip--clickable { padding-right: 10rpx; }
.checkin-time-chip--pressed { opacity: 0.68; transform: scale(0.97); }
.checkin-time-dot { width: 8rpx; height: 8rpx; border-radius: 50%; background: #baf8d9; box-shadow: 0 0 8rpx rgba(186, 248, 217, 0.7); }
.checkin-time-arrow { margin-left: 2rpx; color: rgba(255, 255, 255, 0.72); font-size: 28rpx; line-height: 1; }
.checkin-time-empty { position: relative; margin-top: 18rpx; padding-top: 15rpx; border-top: 1rpx solid rgba(255, 255, 255, 0.18); color: rgba(255, 255, 255, 0.62); font-size: 21rpx; }
.section { margin-top: 20rpx; padding: 22rpx; border: 1rpx solid #e1ebef; border-radius: 16rpx; background: #fff; box-shadow: 0 6rpx 18rpx rgba(24, 76, 98, 0.05); }
.section-heading { display: flex; align-items: center; justify-content: space-between; margin-bottom: 16rpx; }
.section-heading > view { display: flex; flex-direction: column; }
.section-title { font-size: 28rpx; font-weight: 650; }
.section-subtitle { margin-top: 4rpx; color: #8a9fa8; font-size: 21rpx; }
.text-action { padding: 10rpx 0 10rpx 24rpx; color: #0b86d4; font-size: 23rpx; }
.map-wrap { width: 100%; height: 330rpx; border-radius: 14rpx; overflow: hidden; background: #eaf3f6; }
.map-view { width: 100%; height: 330rpx; }
.address-row { display: flex; align-items: center; justify-content: space-between; margin-top: 14rpx; }
.address-text { min-width: 0; color: var(--mci-text-secondary, #4d6975); font-size: 23rpx; line-height: 34rpx; }
.address-retry { flex-shrink: 0; color: var(--mci-text-link, #0b86d4); }
.form-section { padding-top: 8rpx; padding-bottom: 8rpx; }
.field { display: flex; flex-direction: column; align-items: stretch; min-height: 92rpx; padding: 18rpx 0; border-bottom: 1rpx solid #edf3f5; }
.field:last-child { border-bottom: none; }
.field--textarea { padding-bottom: 20rpx; }
.field-heading { display: flex; align-items: center; justify-content: space-between; min-height: 48rpx; }
.field-label { color: #536f7a; font-size: 25rpx; font-weight: 600; }
.field-textarea-wrap { position: relative; width: 100%; }
.field-textarea { box-sizing: border-box; width: 100%; min-height: 180rpx; padding: 10rpx 0 36rpx; color: #233f4b; font-size: 25rpx; line-height: 38rpx; }
.field-count { position: absolute; right: 0; bottom: 4rpx; color: #a0afb5; font-size: 20rpx; }
.photo-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14rpx; }
.photo-item, .photo-add { position: relative; aspect-ratio: 1; border-radius: 12rpx; overflow: hidden; }
.photo-item image { width: 100%; height: 100%; }
.photo-upload-status { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8rpx; padding: 16rpx; background: rgba(5, 38, 50, 0.68); color: #fff; text-align: center; font-size: 21rpx; }
.photo-upload-spinner { width: 30rpx; height: 30rpx; border: 3rpx solid rgba(255, 255, 255, 0.35); border-top-color: #fff; border-radius: 50%; animation: photo-upload-spin 0.8s linear infinite; }
.photo-retry { padding: 7rpx 18rpx; border: 1rpx solid rgba(255, 255, 255, 0.72); border-radius: 999rpx; background: rgba(255, 255, 255, 0.14); font-size: 20rpx; }
.photo-upload-summary { display: block; margin-top: 14rpx; color: #6d8792; font-size: 21rpx; line-height: 30rpx; }
.photo-remove { position: absolute; top: 6rpx; right: 6rpx; display: flex; align-items: center; justify-content: center; width: 40rpx; height: 40rpx; border-radius: 50%; background: rgba(0, 0, 0, 0.55); color: #fff; font-size: 30rpx; }
.photo-add { display: flex; flex-direction: column; align-items: center; justify-content: center; border: 2rpx dashed #cbdce3; background: #f5f9fa; color: #748d98; font-size: 22rpx; }
.photo-add image { width: 54rpx; height: 54rpx; margin-bottom: 8rpx; }
.privacy-note { display: flex; align-items: flex-start; margin: 18rpx 8rpx 0; color: #8a9fa8; font-size: 21rpx; line-height: 32rpx; }
.privacy-mark { flex: 0 0 auto; width: 8rpx; height: 8rpx; margin: 12rpx 12rpx 0 0; border-radius: 50%; background: #1f9d72; }
.submit-bar { position: fixed; right: 0; bottom: 0; left: 0; z-index: 5; padding: 16rpx 24rpx calc(16rpx + var(--mci-safe-bottom)); border-top: 1rpx solid #e1ebef; background: rgba(255, 255, 255, 0.96); }
.submit-button { display: flex; align-items: center; justify-content: center; gap: 12rpx; width: 100%; height: 84rpx; margin: 0; border: none; border-radius: 16rpx; background: #e94b2c; color: #fff; font-size: 28rpx; font-weight: 650; line-height: 84rpx; box-shadow: 0 9rpx 24rpx rgba(233, 75, 44, 0.22); }
.submit-check-icon { display: flex; align-items: center; justify-content: center; width: 34rpx; height: 34rpx; border: 3rpx solid rgba(255,255,255,.88); border-radius: 50%; font-size: 22rpx; line-height: 1; }
.submit-button::after { border: none; }
@keyframes photo-upload-spin { to { transform: rotate(360deg); } }
</style>
